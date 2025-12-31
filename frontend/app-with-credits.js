// ============================================================================
// MEESHO IMAGE VARIANT GENERATOR - FRONTEND WITH CREDIT SYSTEM
// ============================================================================

// Gradient color combinations
const GRADIENT_COMBINATIONS = [
    [[255, 0, 128], [128, 0, 255]],
    [[0, 128, 255], [0, 255, 128]],
    [[255, 128, 0], [255, 0, 128]],
    [[128, 0, 255], [0, 128, 255]],
    [[255, 0, 0], [255, 128, 0]],
    [[0, 255, 128], [0, 128, 255]],
    [[255, 215, 0], [255, 0, 128]],
    [[255, 0, 255], [128, 0, 255]],
    [[255, 182, 193], [255, 218, 185]],
    [[173, 216, 230], [221, 160, 221]],
];

// State management
let selectedImage = null;
let generatedImages = [];
let isGenerating = false;
let apiConnected = false;
let userCredits = 0;
let maxVariantsAllowed = 0;
let userFingerprint = '';

// API Configuration
const API_BASE_URL = 'http://localhost:3000/api'; // Change this to your backend URL

// DOM Elements
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const uploadPrompt = document.getElementById('uploadPrompt');
const imagePreview = document.getElementById('imagePreview');
const previewImg = document.getElementById('previewImg');
const generateBtn = document.getElementById('generateBtn');
const btnText = document.getElementById('btnText');
const settingsToggle = document.getElementById('settingsToggle');
const settingsText = document.getElementById('settingsText');
const settingsPanel = document.getElementById('settingsPanel');
const progressSection = document.getElementById('progressSection');
const progressBar = document.getElementById('progressBar');
const progressText = document.getElementById('progressText');
const progressCount = document.getElementById('progressCount');
const resultsSection = document.getElementById('resultsSection');
const imagesGrid = document.getElementById('imagesGrid');
const imageCount = document.getElementById('imageCount');
const downloadAllBtn = document.getElementById('downloadAllBtn');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const apiStatus = document.getElementById('apiStatus');

// Settings elements
const numVariantsSlider = document.getElementById('numVariants');
const variantValue = document.getElementById('variantValue');
const borderWidthSlider = document.getElementById('borderWidth');
const borderValue = document.getElementById('borderValue');
const useGradientCheckbox = document.getElementById('useGradient');
const categoryIdInput = document.getElementById('categoryId');
const shippingPriceInput = document.getElementById('shippingPrice');
const enableMeeshoCheckbox = document.getElementById('enableMeesho');

// ============================================================================
// BROWSER FINGERPRINTING
// ============================================================================
function generateFingerprint() {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = 200;
    canvas.height = 50;
    
    // Canvas fingerprint
    ctx.textBaseline = 'top';
    ctx.font = '14px Arial';
    ctx.fillStyle = '#f60';
    ctx.fillRect(125, 1, 62, 20);
    ctx.fillStyle = '#069';
    ctx.fillText('Browser Fingerprint', 2, 15);
    const canvasData = canvas.toDataURL();
    
    // Collect browser info
    const screenInfo = `${screen.width}x${screen.height}x${screen.colorDepth}`;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const language = navigator.language;
    const platform = navigator.platform;
    const userAgent = navigator.userAgent;
    const hardwareConcurrency = navigator.hardwareConcurrency || 0;
    const deviceMemory = navigator.deviceMemory || 0;
    
    // Combine all info
    const data = `${canvasData}:${screenInfo}:${timezone}:${language}:${platform}:${userAgent}:${hardwareConcurrency}:${deviceMemory}`;
    
    // Generate hash
    return hashString(data);
}

function hashString(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // Convert to 32bit integer
    }
    return Math.abs(hash).toString(36);
}

// ============================================================================
// INITIALIZATION
// ============================================================================
async function init() {
    // Generate browser fingerprint
    userFingerprint = generateFingerprint();
    console.log('Browser fingerprint generated:', userFingerprint);
    
    // Check API and credits
    await checkAPIConnection();
    await checkUserCredits();
}

async function checkAPIConnection() {
    try {
        const response = await fetch(`${API_BASE_URL}/health`);
        if (response.ok) {
            const data = await response.json();
            apiConnected = true;
            
            let statusHTML = '✅ Backend API connected';
            if (data.vpn_detection_enabled) {
                statusHTML += ' | VPN Detection: ON';
            }
            
            apiStatus.innerHTML = `<p class="text-sm text-green-800 font-medium">${statusHTML}</p>`;
            apiStatus.className = 'mb-6 p-4 bg-green-50 border-l-4 border-green-400 rounded';
        } else {
            throw new Error('API not responding');
        }
    } catch (error) {
        apiConnected = false;
        apiStatus.innerHTML = '<p class="text-sm text-red-800 font-medium">❌ Backend API not connected. All features disabled.</p>';
        apiStatus.className = 'mb-6 p-4 bg-red-50 border-l-4 border-red-400 rounded';
        generateBtn.disabled = true;
    }
}

async function checkUserCredits() {
    if (!apiConnected) return;
    
    try {
        const response = await fetch(`${API_BASE_URL}/check-credits`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                fingerprint: userFingerprint
            })
        });
        
        const data = await response.json();
        
        if (!data.success) {
            // VPN detected or other error
            apiStatus.innerHTML = `<p class="text-sm text-red-800 font-medium">🚫 ${data.error || data.message}</p>`;
            apiStatus.className = 'mb-6 p-4 bg-red-50 border-l-4 border-red-400 rounded';
            generateBtn.disabled = true;
            return;
        }
        
        userCredits = data.credits;
        maxVariantsAllowed = data.maxVariants;
        
        // Update UI based on credits
        if (userCredits > 0) {
            apiStatus.innerHTML = `
                <div class="flex items-center justify-between">
                    <p class="text-sm text-blue-800 font-medium">
                        🎉 Demo Credit Available: ${userCredits} free credit(s) | Max ${maxVariantsAllowed} variants per generation
                    </p>
                </div>
            `;
            apiStatus.className = 'mb-6 p-4 bg-blue-50 border-l-4 border-blue-400 rounded';
            
            // Limit slider
            numVariantsSlider.max = maxVariantsAllowed;
            if (parseInt(numVariantsSlider.value) > maxVariantsAllowed) {
                numVariantsSlider.value = maxVariantsAllowed;
                variantValue.textContent = maxVariantsAllowed;
            }
        } else {
            apiStatus.innerHTML = `
                <p class="text-sm text-orange-800 font-medium">
                    ⚠️ No credits remaining. You've used your free demo credit. Total generated: ${data.totalGenerated} variants
                </p>
            `;
            apiStatus.className = 'mb-6 p-4 bg-orange-50 border-l-4 border-orange-400 rounded';
            generateBtn.disabled = true;
        }
    } catch (error) {
        console.error('Error checking credits:', error);
    }
}

// Initialize on load
init();

// ============================================================================
// EVENT LISTENERS
// ============================================================================
dropZone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', handleFileSelect);
generateBtn.addEventListener('click', generateVariants);
downloadAllBtn.addEventListener('click', downloadAll);
settingsToggle.addEventListener('click', toggleSettings);

numVariantsSlider.addEventListener('input', (e) => {
    let value = parseInt(e.target.value);
    if (maxVariantsAllowed > 0 && value > maxVariantsAllowed) {
        value = maxVariantsAllowed;
        e.target.value = maxVariantsAllowed;
    }
    variantValue.textContent = value;
});

borderWidthSlider.addEventListener('input', (e) => {
    borderValue.textContent = e.target.value;
});

// Drag and drop
dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('border-purple-500', 'bg-purple-50');
});

dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('border-purple-500', 'bg-purple-50');
});

dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('border-purple-500', 'bg-purple-50');
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) {
        handleFile(file);
    }
});

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================
function toggleSettings() {
    const isHidden = settingsPanel.classList.contains('hidden');
    if (isHidden) {
        settingsPanel.classList.remove('hidden');
        settingsText.textContent = 'Hide Settings';
    } else {
        settingsPanel.classList.add('hidden');
        settingsText.textContent = 'Show Settings';
    }
}

function handleFileSelect(e) {
    const file = e.target.files[0];
    if (file) handleFile(file);
}

function handleFile(file) {
    if (!file.type.startsWith('image/')) {
        alert('Please upload an image file');
        return;
    }

    if (file.size > 5 * 1024 * 1024) {
        alert('File size must be less than 5MB');
        return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
        selectedImage = new Image();
        selectedImage.onload = () => {
            previewImg.src = e.target.result;
            uploadPrompt.classList.add('hidden');
            imagePreview.classList.remove('hidden');
        };
        selectedImage.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function applyGradientBorder(img, borderWidth) {
    const colors = GRADIENT_COMBINATIONS[Math.floor(Math.random() * GRADIENT_COMBINATIONS.length)];
    const [color1, color2] = colors;

    canvas.width = img.width + (borderWidth * 2);
    canvas.height = img.height + (borderWidth * 2);

    // Create gradient
    const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    gradient.addColorStop(0, `rgb(${color1[0]}, ${color1[1]}, ${color1[2]})`);
    gradient.addColorStop(1, `rgb(${color2[0]}, ${color2[1]}, ${color2[2]})`);

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, borderWidth, borderWidth);
}

// ============================================================================
// IMAGE GENERATION WITH CREDIT CHECK
// ============================================================================
async function generateVariants() {
    if (!selectedImage || isGenerating || !apiConnected) return;

    const numVariants = parseInt(numVariantsSlider.value);
    const borderWidth = parseInt(borderWidthSlider.value);
    const useGradient = useGradientCheckbox.checked;
    const enableMeesho = enableMeeshoCheckbox.checked && apiConnected;

    // Check credits with backend
    try {
        const response = await fetch(`${API_BASE_URL}/generate`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                fingerprint: userFingerprint,
                numVariants: numVariants
            })
        });

        const result = await response.json();

        if (!result.success) {
            alert(result.message || result.error);
            if (result.error === 'No credits remaining') {
                generateBtn.disabled = true;
                await checkUserCredits();
            }
            return;
        }

        // Update credits
        userCredits = result.creditsRemaining;
        const actualVariants = result.variantsGenerated;

        console.log(`✓ Generation authorized: ${actualVariants} variants, ${userCredits} credits remaining`);

    } catch (error) {
        console.error('Error checking credits:', error);
        alert('Failed to verify credits. Please try again.');
        return;
    }

    // Proceed with generation
    isGenerating = true;
    generatedImages = [];
    imagesGrid.innerHTML = '';

    generateBtn.disabled = true;
    btnText.innerHTML = '<svg class="inline w-5 h-5 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg> Generating...';
    progressSection.classList.remove('hidden');
    resultsSection.classList.remove('hidden');

    const actualVariants = Math.min(numVariants, maxVariantsAllowed);

    for (let i = 0; i < actualVariants; i++) {
        if (useGradient) {
            applyGradientBorder(selectedImage, borderWidth);
        } else {
            canvas.width = selectedImage.width;
            canvas.height = selectedImage.height;
            ctx.drawImage(selectedImage, 0, 0);
        }

        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
        const url = URL.createObjectURL(blob);
        const filename = `variant_${String(i + 1).padStart(3, '0')}.jpg`;

        generatedImages.push({ url, blob, filename, id: i + 1 });

        // Update progress
        const progress = ((i + 1) / actualVariants) * 100;
        progressBar.style.width = `${progress}%`;
        progressCount.textContent = `${i + 1}/${actualVariants}`;
        progressText.textContent = `Generating variants... (${userCredits} credits remaining)`;

        // Add to grid
        addImageToGrid({ url, filename, id: i + 1 });

        // Small delay
        await new Promise(resolve => setTimeout(resolve, 10));
    }

    // Meesho upload (if enabled)
    if (enableMeesho) {
        await uploadToMeesho();
    }

    isGenerating = false;
    progressText.textContent = `Complete! (${userCredits} credits remaining)`;
    imageCount.textContent = generatedImages.length;

    // Update button and check credits
    if (userCredits > 0) {
        generateBtn.disabled = false;
        btnText.textContent = `✅ Generation Complete! (${userCredits} credits left)`;
        setTimeout(() => {
            btnText.textContent = '📸 Generate Variants';
        }, 3000);
    } else {
        generateBtn.disabled = true;
        btnText.textContent = '❌ No Credits Remaining';
    }

    // Refresh credit status
    await checkUserCredits();
}

function addImageToGrid(image) {
    const div = document.createElement('div');
    div.className = 'group relative bg-gray-50 rounded-lg overflow-hidden shadow-md hover:shadow-xl transition-all';
    div.innerHTML = `
        <img src="${image.url}" alt="${image.filename}" class="w-full h-48 object-cover">
        <div class="absolute inset-0 bg-black bg-opacity-0 group-hover:bg-opacity-50 transition-all flex items-center justify-center">
            <button onclick="downloadImage(${image.id})" class="opacity-0 group-hover:opacity-100 bg-white text-gray-800 px-4 py-2 rounded-lg font-medium hover:bg-gray-100 transition-all">
                Download
            </button>
        </div>
        <div class="p-2 text-center">
            <p class="text-xs text-gray-600 font-mono">${image.filename}</p>
        </div>
    `;
    imagesGrid.appendChild(div);
    imageCount.textContent = generatedImages.length;
}

window.downloadImage = function(id) {
    const image = generatedImages.find(img => img.id === id);
    if (image) {
        const a = document.createElement('a');
        a.href = image.url;
        a.download = image.filename;
        a.click();
    }
};

async function downloadAll() {
    for (const image of generatedImages) {
        const a = document.createElement('a');
        a.href = image.url;
        a.download = image.filename;
        a.click();
        await new Promise(resolve => setTimeout(resolve, 100));
    }
}

// ============================================================================
// MEESHO API INTEGRATION (via backend)
// ============================================================================
async function uploadToMeesho() {
    if (!apiConnected) {
        console.log('Backend API not connected');
        return;
    }

    const categoryId = categoryIdInput.value;
    const shippingPrice = parseFloat(shippingPriceInput.value);

    if (!categoryId) {
        alert('Please enter Category ID');
        return;
    }

    progressText.textContent = 'Uploading to Meesho...';

    for (let i = 0; i < generatedImages.length; i++) {
        const image = generatedImages[i];
        progressCount.textContent = `${i + 1}/${generatedImages.length}`;
        progressText.textContent = `Uploading to Meesho... (${i + 1}/${generatedImages.length})`;

        try {
            const formData = new FormData();
            formData.append('image', image.blob, image.filename);
            formData.append('categoryId', categoryId);
            formData.append('shippingPrice', shippingPrice);
            formData.append('fingerprint', userFingerprint);

            const response = await fetch(`${API_BASE_URL}/upload`, {
                method: 'POST',
                body: formData
            });

            const result = await response.json();
            
            if (result.success) {
                console.log(`Image ${i + 1} uploaded successfully:`, result.data);
            } else {
                console.error(`Error uploading image ${i + 1}:`, result.error);
            }
        } catch (error) {
            console.error(`Error uploading image ${i + 1}:`, error);
        }

        await new Promise(resolve => setTimeout(resolve, 500));
    }

    progressText.textContent = 'Upload complete!';
}
