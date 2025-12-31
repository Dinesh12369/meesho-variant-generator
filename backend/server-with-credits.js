// ============================================================================
// MEESHO IMAGE VARIANT GENERATOR - SECURE BACKEND WITH CREDIT SYSTEM
// ============================================================================

require('dotenv').config();
const express = require('express');
const multer = require('multer');
const axios = require('axios');
const FormData = require('form-data');
const cors = require('cors');
const crypto = require('crypto');

const app = express();
const upload = multer({ 
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024 // 5MB limit
    }
});

// ============================================================================
// CREDIT SYSTEM & USER TRACKING
// ============================================================================
const userCredits = new Map(); // In production, use a database (Redis/MongoDB)
const ipBlacklist = new Set(); // Blocked IPs
const vpnCache = new Map(); // Cache VPN check results

const CREDIT_LIMITS = {
    FREE_CREDITS: 1, // Only 1 free credit per user
    DEMO_VARIANTS_LIMIT: 10 // Limit variants for demo users
};

// VPN/Proxy detection API keys (get free keys from these services)
const VPN_DETECTION = {
    // IPQualityScore (free tier: 5000 requests/month)
    IPQS_KEY: process.env.IPQS_API_KEY || '',
    
    // ProxyCheck.io (free tier: 1000 requests/day)
    PROXYCHECK_KEY: process.env.PROXYCHECK_API_KEY || '',
    
    // IP-API (free, no key needed, but rate limited)
    enabled: process.env.ENABLE_VPN_CHECK === 'true'
};

// ============================================================================
// MEESHO CONFIGURATION
// ============================================================================
const MEESHO_CONFIG = {
    email: process.env.MEESHO_EMAIL || "admin@gmail.com",
    password: process.env.MEESHO_PASSWORD || "Meesho@123",
    supplier_id: process.env.MEESHO_SUPPLIER_ID || "651311",
    identifier: process.env.MEESHO_IDENTIFIER || "g9mgu",
    session_cookies: {}
};

// ============================================================================
// MIDDLEWARE
// ============================================================================
const allowedOrigins = process.env.ALLOWED_ORIGINS 
    ? process.env.ALLOWED_ORIGINS.split(',')
    : ['http://localhost:8080', 'http://127.0.0.1:8080'];

app.use(cors({
    origin: function(origin, callback) {
        if (!origin) return callback(null, true);
        if (allowedOrigins.indexOf(origin) !== -1 || process.env.NODE_ENV === 'development') {
            callback(null, true);
        } else {
            callback(new Error('Not allowed by CORS'));
        }
    },
    credentials: true
}));

app.use(express.json());

// Get real IP address (handles proxies and load balancers)
function getRealIP(req) {
    const forwarded = req.headers['x-forwarded-for'];
    const realIP = req.headers['x-real-ip'];
    const cfIP = req.headers['cf-connecting-ip']; // Cloudflare
    
    if (cfIP) return cfIP;
    if (realIP) return realIP;
    if (forwarded) return forwarded.split(',')[0].trim();
    return req.socket.remoteAddress || req.connection.remoteAddress;
}

// Request logging with IP
app.use((req, res, next) => {
    const ip = getRealIP(req);
    console.log(`${new Date().toISOString()} - ${ip} - ${req.method} ${req.path}`);
    req.clientIP = ip;
    next();
});

// ============================================================================
// VPN/PROXY DETECTION FUNCTIONS
// ============================================================================

/**
 * Check if IP is using VPN/Proxy using multiple detection methods
 */
async function isVPNorProxy(ip) {
    // Skip detection if disabled or localhost
    if (!VPN_DETECTION.enabled || ip === '127.0.0.1' || ip === '::1' || ip.startsWith('192.168.')) {
        return { isVPN: false, method: 'disabled/localhost' };
    }

    // Check cache first
    if (vpnCache.has(ip)) {
        const cached = vpnCache.get(ip);
        if (Date.now() - cached.timestamp < 3600000) { // 1 hour cache
            return cached.result;
        }
    }

    let result = { isVPN: false, method: 'none', details: {} };

    try {
        // Method 1: IPQualityScore (most accurate)
        if (VPN_DETECTION.IPQS_KEY) {
            try {
                const response = await axios.get(
                    `https://ipqualityscore.com/api/json/ip/${VPN_DETECTION.IPQS_KEY}/${ip}`,
                    { timeout: 5000 }
                );
                const data = response.data;
                
                result = {
                    isVPN: data.vpn || data.proxy || data.tor || data.bot,
                    method: 'IPQualityScore',
                    details: {
                        vpn: data.vpn,
                        proxy: data.proxy,
                        tor: data.tor,
                        bot: data.bot,
                        fraud_score: data.fraud_score
                    }
                };
                
                if (result.isVPN) {
                    vpnCache.set(ip, { result, timestamp: Date.now() });
                    return result;
                }
            } catch (error) {
                console.log('IPQualityScore check failed:', error.message);
            }
        }

        // Method 2: ProxyCheck.io
        if (VPN_DETECTION.PROXYCHECK_KEY) {
            try {
                const response = await axios.get(
                    `https://proxycheck.io/v2/${ip}?key=${VPN_DETECTION.PROXYCHECK_KEY}&vpn=1`,
                    { timeout: 5000 }
                );
                const data = response.data[ip];
                
                if (data && data.proxy === 'yes') {
                    result = {
                        isVPN: true,
                        method: 'ProxyCheck',
                        details: {
                            proxy: data.proxy,
                            type: data.type
                        }
                    };
                    vpnCache.set(ip, { result, timestamp: Date.now() });
                    return result;
                }
            } catch (error) {
                console.log('ProxyCheck check failed:', error.message);
            }
        }

        // Method 3: IP-API (free, basic check)
        try {
            const response = await axios.get(
                `http://ip-api.com/json/${ip}?fields=status,proxy,hosting`,
                { timeout: 5000 }
            );
            const data = response.data;
            
            if (data.proxy || data.hosting) {
                result = {
                    isVPN: true,
                    method: 'IP-API',
                    details: {
                        proxy: data.proxy,
                        hosting: data.hosting
                    }
                };
            }
        } catch (error) {
            console.log('IP-API check failed:', error.message);
        }

    } catch (error) {
        console.error('VPN detection error:', error.message);
    }

    // Cache result
    vpnCache.set(ip, { result, timestamp: Date.now() });
    return result;
}

/**
 * Generate a unique fingerprint for the user
 */
function generateFingerprint(req) {
    const ip = req.clientIP;
    const userAgent = req.headers['user-agent'] || '';
    const acceptLanguage = req.headers['accept-language'] || '';
    const acceptEncoding = req.headers['accept-encoding'] || '';
    
    // Create a hash from multiple factors
    const data = `${ip}:${userAgent}:${acceptLanguage}:${acceptEncoding}`;
    return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * Get or create user session
 */
function getUserSession(req, fingerprint) {
    const ip = req.clientIP;
    const sessionKey = `${ip}:${fingerprint}`;
    
    if (!userCredits.has(sessionKey)) {
        userCredits.set(sessionKey, {
            ip: ip,
            fingerprint: fingerprint,
            credits: CREDIT_LIMITS.FREE_CREDITS,
            createdAt: Date.now(),
            lastUsed: Date.now(),
            totalGenerated: 0
        });
    }
    
    return userCredits.get(sessionKey);
}

// ============================================================================
// CREDIT SYSTEM MIDDLEWARE
// ============================================================================
async function checkCredits(req, res, next) {
    const ip = req.clientIP;
    const fingerprint = req.body.fingerprint || generateFingerprint(req);
    
    // Check if IP is blacklisted
    if (ipBlacklist.has(ip)) {
        return res.status(403).json({
            success: false,
            error: 'Access denied',
            message: 'Your IP has been blocked due to abuse'
        });
    }
    
    // Check for VPN/Proxy
    const vpnCheck = await isVPNorProxy(ip);
    if (vpnCheck.isVPN) {
        console.log(`🚫 VPN/Proxy detected: ${ip} - Method: ${vpnCheck.method}`);
        return res.status(403).json({
            success: false,
            error: 'VPN or Proxy detected',
            message: 'Please disable VPN/Proxy to use this service',
            details: vpnCheck.details
        });
    }
    
    // Get or create user session
    const session = getUserSession(req, fingerprint);
    
    // Check if user has credits
    if (session.credits <= 0) {
        return res.status(403).json({
            success: false,
            error: 'No credits remaining',
            message: 'You have used your free demo credit. Please contact support for more credits.',
            session: {
                credits: session.credits,
                totalGenerated: session.totalGenerated
            }
        });
    }
    
    // Attach session to request
    req.userSession = session;
    req.fingerprint = fingerprint;
    next();
}

// ============================================================================
// API ENDPOINTS
// ============================================================================

// Health check endpoint
app.get('/api/health', (req, res) => {
    res.json({ 
        status: 'ok', 
        message: 'Backend API is running',
        meesho_configured: Boolean(MEESHO_CONFIG.identifier && MEESHO_CONFIG.supplier_id),
        vpn_detection_enabled: VPN_DETECTION.enabled,
        timestamp: new Date().toISOString()
    });
});

// Check user credits
app.post('/api/check-credits', async (req, res) => {
    try {
        const ip = req.clientIP;
        const fingerprint = req.body.fingerprint || generateFingerprint(req);
        
        // Check VPN
        const vpnCheck = await isVPNorProxy(ip);
        if (vpnCheck.isVPN) {
            return res.json({
                success: false,
                allowed: false,
                error: 'VPN or Proxy detected',
                message: 'Please disable VPN/Proxy to use this service'
            });
        }
        
        // Get session
        const session = getUserSession(req, fingerprint);
        
        res.json({
            success: true,
            allowed: session.credits > 0,
            credits: session.credits,
            maxVariants: session.credits > 0 ? CREDIT_LIMITS.DEMO_VARIANTS_LIMIT : 0,
            totalGenerated: session.totalGenerated,
            message: session.credits > 0 
                ? `You have ${session.credits} free credit(s) remaining` 
                : 'No credits remaining'
        });
    } catch (error) {
        console.error('Error checking credits:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Generate variants (with credit check)
app.post('/api/generate', checkCredits, async (req, res) => {
    try {
        const { numVariants } = req.body;
        const session = req.userSession;
        
        // Enforce demo limits
        const allowedVariants = Math.min(numVariants, CREDIT_LIMITS.DEMO_VARIANTS_LIMIT);
        
        if (numVariants > CREDIT_LIMITS.DEMO_VARIANTS_LIMIT) {
            console.log(`⚠️  User requested ${numVariants} variants, limiting to ${CREDIT_LIMITS.DEMO_VARIANTS_LIMIT}`);
        }
        
        // Deduct credit
        session.credits -= 1;
        session.totalGenerated += allowedVariants;
        session.lastUsed = Date.now();
        
        console.log(`✓ Credit used - IP: ${req.clientIP}, Remaining: ${session.credits}, Generated: ${allowedVariants} variants`);
        
        res.json({
            success: true,
            allowed: true,
            variantsGenerated: allowedVariants,
            creditsRemaining: session.credits,
            message: `Generated ${allowedVariants} variants. ${session.credits} credit(s) remaining.`
        });
        
    } catch (error) {
        console.error('Error in generate:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Upload image to Meesho (requires credits)
app.post('/api/upload', checkCredits, upload.single('image'), async (req, res) => {
    try {
        const { categoryId, shippingPrice } = req.body;
        const imageFile = req.file;

        if (!imageFile) {
            return res.status(400).json({ success: false, error: 'No image provided' });
        }

        console.log(`Processing upload for category ${categoryId} - IP: ${req.clientIP}`);

        // Upload image to Meesho
        const uploadResult = await uploadImageToMeesho(imageFile);
        
        if (!uploadResult.success) {
            return res.status(500).json({ 
                success: false, 
                error: 'Failed to upload image to Meesho',
                details: uploadResult.error 
            });
        }

        const imageUrl = uploadResult.image_url;
        console.log('✓ Image uploaded successfully');

        // Check for duplicate PID
        const duplicatePid = await checkDuplicatePid(categoryId, imageUrl);
        
        // Get transfer price
        const shippingResult = await getTransferPrice(categoryId, shippingPrice, duplicatePid);

        // Return result
        res.json({
            success: true,
            data: {
                image_url: imageUrl,
                duplicate_pid: duplicatePid,
                shipping_info: shippingResult,
                category_id: categoryId,
                shipping_price: shippingPrice
            },
            creditsRemaining: req.userSession.credits
        });

    } catch (error) {
        console.error('❌ Error in upload endpoint:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message
        });
    }
});

// Admin endpoint to view stats (protect this in production!)
app.get('/api/admin/stats', (req, res) => {
    // In production, add authentication here!
    const adminKey = req.headers['x-admin-key'];
    if (adminKey !== process.env.ADMIN_KEY) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    
    const stats = {
        totalUsers: userCredits.size,
        activeUsers: Array.from(userCredits.values()).filter(s => s.credits > 0).length,
        totalVariantsGenerated: Array.from(userCredits.values()).reduce((sum, s) => sum + s.totalGenerated, 0),
        blockedIPs: ipBlacklist.size,
        vpnCacheSize: vpnCache.size
    };
    
    res.json(stats);
});

// Admin endpoint to reset user credits (protect this!)
app.post('/api/admin/reset-credits', (req, res) => {
    const adminKey = req.headers['x-admin-key'];
    if (adminKey !== process.env.ADMIN_KEY) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    
    const { ip, fingerprint } = req.body;
    const sessionKey = `${ip}:${fingerprint}`;
    
    if (userCredits.has(sessionKey)) {
        userCredits.delete(sessionKey);
        res.json({ success: true, message: 'Credits reset for user' });
    } else {
        res.status(404).json({ success: false, message: 'User not found' });
    }
});

// ============================================================================
// MEESHO API FUNCTIONS
// ============================================================================

function getMeeshoHeaders() {
    return {
        'identifier': MEESHO_CONFIG.identifier,
        'supplier-id': MEESHO_CONFIG.supplier_id,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'application/json',
        'Origin': 'https://supplier.meesho.com',
        'Referer': 'https://supplier.meesho.com/'
    };
}

function getCookieString() {
    return Object.entries(MEESHO_CONFIG.session_cookies)
        .map(([key, value]) => `${key}=${value}`)
        .join('; ');
}

async function uploadImageToMeesho(imageFile) {
    try {
        const formData = new FormData();
        formData.append('file', imageFile.buffer, {
            filename: imageFile.originalname,
            contentType: imageFile.mimetype
        });
        formData.append('data', 'undefined');

        const response = await axios.post(
            'https://supplier.meesho.com/catalogingapi/api/singleCatalogUpload/uploadSingleCatalogImages',
            formData,
            {
                headers: {
                    ...getMeeshoHeaders(),
                    ...formData.getHeaders(),
                    'Cookie': getCookieString()
                },
                maxContentLength: Infinity,
                maxBodyLength: Infinity,
                timeout: 30000
            }
        );

        return { 
            success: true, 
            image_url: response.data.image 
        };
    } catch (error) {
        console.error('Error uploading to Meesho:', error.response?.data || error.message);
        return { 
            success: false, 
            error: error.response?.data?.message || error.message 
        };
    }
}

async function checkDuplicatePid(categoryId, imageUrl) {
    try {
        const response = await axios.post(
            'https://supplier.meesho.com/catalogingapi/api/priceRecommendation/fetchDuplicatePid',
            {
                is_old_image_match_enabled: true,
                sscat_id: parseInt(categoryId),
                image_url: imageUrl
            },
            {
                headers: {
                    ...getMeeshoHeaders(),
                    'Content-Type': 'application/json',
                    'Cookie': getCookieString()
                },
                timeout: 30000
            }
        );

        return response.data?.data?.duplicate_pid || null;
    } catch (error) {
        console.error('Error checking duplicate:', error.response?.data || error.message);
        return null;
    }
}

async function getTransferPrice(categoryId, price, duplicatePid) {
    try {
        const payload = {
            sscat_id: parseInt(categoryId),
            gst_percentage: 0,
            price: parseInt(price),
            supplier_id: parseInt(MEESHO_CONFIG.supplier_id),
            gst_type: "GSTIN"
        };

        if (duplicatePid) {
            payload.duplicate_pid = duplicatePid;
        }

        const response = await axios.post(
            'https://supplier.meesho.com/catalogingapi/api/singleCatalogUpload/getTransferPrice',
            payload,
            {
                headers: {
                    ...getMeeshoHeaders(),
                    'Content-Type': 'application/json',
                    'Cookie': getCookieString()
                },
                timeout: 30000
            }
        );

        return response.data;
    } catch (error) {
        console.error('Error getting transfer price:', error.response?.data || error.message);
        return null;
    }
}

// ============================================================================
// ERROR HANDLING
// ============================================================================
app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    res.status(500).json({
        success: false,
        error: 'Internal server error',
        message: process.env.NODE_ENV === 'development' ? err.message : 'An error occurred'
    });
});

app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: 'Endpoint not found',
        path: req.path
    });
});

// ============================================================================
// SERVER STARTUP
// ============================================================================
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`
╔════════════════════════════════════════════════════════════╗
║  Meesho Variant Generator - Backend API with Credits      ║
║  Server running on port ${PORT}                              ║
║                                                            ║
║  Credit System: ENABLED ✓                                 ║
║  Free Credits per User: ${CREDIT_LIMITS.FREE_CREDITS}                             ║
║  Demo Variant Limit: ${CREDIT_LIMITS.DEMO_VARIANTS_LIMIT}                                ║
║  VPN Detection: ${VPN_DETECTION.enabled ? 'ENABLED ✓' : 'DISABLED ✗'}                         ║
║                                                            ║
║  Endpoints:                                                ║
║  • GET  /api/health           - Health check              ║
║  • POST /api/check-credits    - Check user credits        ║
║  • POST /api/generate         - Generate variants         ║
║  • POST /api/upload           - Upload to Meesho          ║
║                                                            ║
║  ⚠️  SECURITY FEATURES:                                    ║
║  • IP-based tracking                                       ║
║  • Browser fingerprinting                                  ║
║  • VPN/Proxy detection                                     ║
║  • Credit limiting system                                  ║
╚════════════════════════════════════════════════════════════╝
    `);
});

process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully...');
    process.exit(0);
});

process.on('SIGINT', () => {
    console.log('SIGINT received, shutting down gracefully...');
    process.exit(0);
});
