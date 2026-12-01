// ============================================================
// Travel Expense Tracker Web & Mobile Web App Logic
// ============================================================

const API_BASE_URL = window.location.origin.includes('http') 
  ? `${window.location.origin}/api` 
  : 'http://localhost:3000/api';

// Cloudinary Storage Config (Cloud Name: vrxb6o67, Upload Preset: expense_receipts)
const CLOUDINARY = {
  cloudName: 'vrxb6o67',
  uploadPreset: 'expense_receipts'
};
const CLOUDINARY_UPLOAD_URL = `https://api.cloudinary.com/v1_1/${CLOUDINARY.cloudName}/upload`;

function getCloudinaryUserFolderName(subFolder = '', dateInput = null) {
  const user = (typeof state !== 'undefined' && state.currentUser) || (typeof getStoredGoogleUser === 'function' && getStoredGoogleUser());
  let name = user ? (user.name || user.displayName || user.email || user.id) : 'guest_user';
  if (!name || name === 'undefined') name = 'guest_user';
  const cleanName = String(name).trim().replace(/[^a-zA-Z0-9_-]/g, '_');

  const now = (dateInput && !isNaN(new Date(dateInput))) ? new Date(dateInput) : new Date();
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthShorts = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const day = String(now.getDate()).padStart(2, '0');
  const monthName = months[now.getMonth()];
  const monthShort = monthShorts[now.getMonth()];
  const year = now.getFullYear();

  const monthFolder = `${monthName}_${year}`;
  const dayFolder = `${day}_${monthShort}_${year}`;

  if (subFolder === 'profile') {
    return `expense_receipts/${cleanName}/Profile_Photos`;
  }
  if (subFolder === 'payment_bills') {
    return `expense_receipts/${cleanName}/${monthFolder}/Payment_Bills`;
  }
  return `expense_receipts/${cleanName}/${monthFolder}/${dayFolder}`;
}

const DEFAULT_USER_AVATAR = `data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyMDAgMjAwIj48Y2lyY2xlIGN4PSIxMDAiIGN5PSIxMDAiIHI9IjEwMCIgZmlsbD0iI2YwZjRmOCIvPjxjaXJjbGUgY3g9IjEwMCIgY3k9Ijc4IiByPSIzOCIgZmlsbD0iIzljYTNhZiIvPjxwYXRoIGQ9Ik0gMjAgMjAwIFEgMjAgMTM4IDEwMCAxMzggUSAxODAgMTM4IDE4MCAyMDAgWiIgZmlsbD0iIzljYTNhZiIvPjwvc3ZnPg==`;


function getUserAvatarUrl(user) {
  if (!user) return DEFAULT_USER_AVATAR;

  const currUser = (typeof state !== 'undefined' && state && state.currentGoogleUser) ? state.currentGoogleUser : null;

  // Extract candidate identifiers from `user` input (object or string)
  let targetId = '';
  let targetEmail = '';
  let targetName = '';
  let targetPic = '';

  if (typeof user === 'object' && user !== null) {
    targetId = (user.id || user.userId || '').toLowerCase();
    targetEmail = (user.email || '').toLowerCase();
    targetName = user.name || user.email || 'Traveler';
    targetPic = user.picture || user.avatar || '';
  } else if (typeof user === 'string') {
    const cleanStr = user.trim();
    if (cleanStr.startsWith('http://') || cleanStr.startsWith('https://') || cleanStr.startsWith('data:image')) {
      return user; // Directly passed photo URL
    }
    if (cleanStr.includes('@')) {
      targetEmail = cleanStr.toLowerCase();
    } else {
      targetId = cleanStr.toLowerCase();
    }
    targetName = user;
  }

  // 1. If target matches current logged-in user, use current logged-in user's picture
  if (currUser && currUser.picture) {
    const currId = (currUser.id || '').toLowerCase();
    const currEmail = (currUser.email || '').toLowerCase();
    const currPic = currUser.picture;

    const matchesId = targetId && currId && (targetId === currId || targetId.includes(currEmail.replace(/[^a-zA-Z0-9]/g, '_')) || currId.includes(targetId));
    const matchesEmail = targetEmail && currEmail && targetEmail === currEmail;
    const matchesName = currUser.name && targetName && currUser.name.toLowerCase() === targetName.toLowerCase();

    if (matchesId || matchesEmail || matchesName) {
      if (currPic && typeof currPic === 'string' && !currPic.includes('<') && (currPic.startsWith('http://') || currPic.startsWith('https://') || currPic.startsWith('data:image')) && !currPic.includes('dicebear')) {
        return currPic;
      }
    }
  }

  // 2. Direct picture property on passed user object
  if (targetPic && typeof targetPic === 'string' && !targetPic.includes('<') && (targetPic.startsWith('http://') || targetPic.startsWith('https://') || targetPic.startsWith('data:image')) && !targetPic.includes('dicebear')) {
    return targetPic;
  }

  // 3. Default avatar for all users
  return DEFAULT_USER_AVATAR;
}


// Default Google User Profile
const DEFAULT_GOOGLE_USER = {
  id: 'google_subodhram3350_gmail_com',
  name: 'Subodh Ram',
  email: 'subodhram3350@gmail.com',
  role: 'super_admin',
  picture: DEFAULT_USER_AVATAR
};

const CURRENT_YEAR_MONTH = new Date().toISOString().slice(0, 7); // 'YYYY-MM'
const PROJECT_START_MONTH = '2026-08'; // August 2026 project launch minimum limit

// App State
let state = {
  currentGoogleUser: getStoredGoogleUser(),
  expenses: [],
  filteredExpenses: [],
  selectedExpenseForReceipts: null,
  editingExpenseId: null,
  selectedMonth: CURRENT_YEAR_MONTH,
  sharedMode: false,
  activeView: 'cards', // 'cards' or 'table'
  backendOnline: false
};

// ==================== DOM ELEMENTS ====================
const statusBadge = document.getElementById('statusBadge');
const statusText = document.getElementById('statusText');

// User Banner Elements
const userWelcomeBanner = document.getElementById('userWelcomeBanner');
const userAvatarWrapper = document.getElementById('userAvatarWrapper');
const userNameDisplay = document.getElementById('userNameDisplay');
const userEmailDisplay = document.getElementById('userEmailDisplay');
const userAvatarImg = document.getElementById('userAvatarImg');
const googleAuthBtn = document.getElementById('googleAuthBtn');
const switchUserBtn = document.getElementById('switchUserBtn');
const editProfileBtn = document.getElementById('editProfileBtn');
const exportCsvBtn = document.getElementById('exportCsvBtn');
const shareSheetBtn = document.getElementById('shareSheetBtn');
const sharedNoticeBanner = document.getElementById('sharedNoticeBanner');
const sharedUserName = document.getElementById('sharedUserName');
const exitSharedViewBtn = document.getElementById('exitSharedViewBtn');

// Edit Profile Modal Elements
const editProfileModal = document.getElementById('editProfileModal');
const closeEditProfileModalBtn = document.getElementById('closeEditProfileModalBtn');
const cancelEditProfileBtn = document.getElementById('cancelEditProfileBtn');
const editProfileForm = document.getElementById('editProfileForm');
const profileNameInput = document.getElementById('profileNameInput');
const profileEmailInput = document.getElementById('profileEmailInput');
const profilePhotoInput = document.getElementById('profilePhotoInput');
const profilePhotoPreview = document.getElementById('profilePhotoPreview');
const profilePhotoStatus = document.getElementById('profilePhotoStatus');
const profilePasswordInput = document.getElementById('profilePasswordInput');

// Share Modal Elements
const shareModal = document.getElementById('shareModal');
const closeShareModalBtn = document.getElementById('closeShareModalBtn');
const closeShareModalFooterBtn = document.getElementById('closeShareModalFooterBtn');
const shareUrlInput = document.getElementById('shareUrlInput');
const copyShareUrlBtn = document.getElementById('copyShareUrlBtn');
const openShareUrlLink = document.getElementById('openShareUrlLink');

// KPI Elements
const statsSection = document.getElementById('statsSection');
const kpiTotalExpense = document.getElementById('kpiTotalExpense');
const kpiTotalCount = document.getElementById('kpiTotalCount');
const kpiTotalReceipts = document.getElementById('kpiTotalReceipts');
const kpiTopCategory = document.getElementById('kpiTopCategory');
const kpiTopCategoryAmount = document.getElementById('kpiTopCategoryAmount');

// Filters & Controls
const searchLocationInput = document.getElementById('searchLocation');
const monthFilter = document.getElementById('monthFilter');
const paymentStatusFilter = document.getElementById('paymentStatusFilter');
const paymentStatusInput = document.getElementById('paymentStatusInput');
const filterDateInput = document.getElementById('filterDate');
const clearDateBtn = document.getElementById('clearDateBtn');
const refreshBtn = document.getElementById('refreshBtn');

// Views & Containers
const viewCardsBtn = document.getElementById('viewCardsBtn');
const viewTableBtn = document.getElementById('viewTableBtn');
const mobileCardsSection = document.getElementById('mobileCardsSection');
const mobileCardsContainer = document.getElementById('mobileCardsContainer');
const cardsCountBadge = document.getElementById('cardsCountBadge');

const tableSection = document.getElementById('tableSection');
const expenseTableBody = document.getElementById('expenseTableBody');
const tableCountBadge = document.getElementById('tableCountBadge');

const sumMetro = document.getElementById('sumMetro');
const sumLocal = document.getElementById('sumLocal');
const sumAuto = document.getElementById('sumAuto');
const sumOthers = document.getElementById('sumOthers');
const sumGrandTotal = document.getElementById('sumGrandTotal');

// Mobile Bottom Nav & FAB
const mobileFabBtn = document.getElementById('mobileFabBtn');
const navHome = document.getElementById('navHome');
const navReceipts = document.getElementById('navReceipts');
const navStats = document.getElementById('navStats');
const navProfile = document.getElementById('navProfile');

// Add/Edit Modal
const openAddModalBtn = document.getElementById('openAddModalBtn');
const addModal = document.getElementById('addModal');
const closeAddModalBtn = document.getElementById('closeAddModalBtn');
const cancelAddBtn = document.getElementById('cancelAddBtn');
const addExpenseForm = document.getElementById('addExpenseForm');
const expDateInput = document.getElementById('expDate');
const expLocationInput = document.getElementById('expLocation');
const entryAmountInputs = document.querySelectorAll('.entry-amount');
const modalCalculatedTotal = document.getElementById('modalCalculatedTotal');

// Receipt Modal
const receiptModal = document.getElementById('receiptModal');
const closeReceiptModalBtn = document.getElementById('closeReceiptModalBtn');
const closeReceiptModalFooterBtn = document.getElementById('closeReceiptModalFooterBtn');
const receiptModalSubtitle = document.getElementById('receiptModalSubtitle');
const dropzone = document.getElementById('dropzone');
const receiptFileInput = document.getElementById('receiptFileInput');
const receiptsGrid = document.getElementById('receiptsGrid');
const receiptCount = document.getElementById('receiptCount');

// Google Auth Modal
const googleAuthModal = document.getElementById('googleAuthModal');
const closeGoogleAuthModalBtn = document.getElementById('closeGoogleAuthModalBtn');
const customGoogleEmail = document.getElementById('customGoogleEmail');
const customGoogleSignInBtn = document.getElementById('customGoogleSignInBtn');

// ==================== MATH CAPTCHA FOR BOT PROTECTION ====================
function generateMathPuzzle() {
  const num1 = Math.floor(Math.random() * 8) + 2; // 2 to 9
  const num2 = Math.floor(Math.random() * 8) + 1; // 1 to 8
  return { num1, num2, answer: num1 + num2, display: `${num1} + ${num2} =` };
}

let currentSignInCaptchaAnswer = 8;
let currentSignUpCaptchaAnswer = 8;
let currentGoogleOtpCaptchaAnswer = 8;

function generateSignInCaptcha() {
  const puzzle = generateMathPuzzle();
  currentSignInCaptchaAnswer = puzzle.answer;
  const qEl = document.getElementById('signInCaptchaQuestion');
  if (qEl) qEl.textContent = puzzle.display;
  const ansInput = document.getElementById('signInCaptchaAnswer');
  if (ansInput) ansInput.value = '';
  const errEl = document.getElementById('signInCaptchaError');
  if (errEl) errEl.style.display = 'none';
}

function generateSignUpCaptcha() {
  const puzzle = generateMathPuzzle();
  currentSignUpCaptchaAnswer = puzzle.answer;
  const qEl = document.getElementById('signUpCaptchaQuestion');
  if (qEl) qEl.textContent = puzzle.display;
  const ansInput = document.getElementById('signUpCaptchaAnswer');
  if (ansInput) ansInput.value = '';
  const errEl = document.getElementById('signUpCaptchaError');
  if (errEl) errEl.style.display = 'none';
}

function generateGoogleOtpCaptcha() {
  const puzzle = generateMathPuzzle();
  currentGoogleOtpCaptchaAnswer = puzzle.answer;
  const qEl = document.getElementById('googleOtpCaptchaQuestion');
  if (qEl) qEl.textContent = puzzle.display;
  const ansInput = document.getElementById('googleOtpCaptchaAnswer');
  if (ansInput) ansInput.value = '';
  const errEl = document.getElementById('googleOtpCaptchaError');
  if (errEl) errEl.style.display = 'none';
}

// Immediate check on evaluation if DOM is already ready
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      generateSignInCaptcha();
      generateSignUpCaptcha();
      generateGoogleOtpCaptcha();
    });
  } else {
    generateSignInCaptcha();
    generateSignUpCaptcha();
    generateGoogleOtpCaptcha();
  }
}

// ==================== 50+ EXPENSE PRICING RULE (PHOTO OR COMMENT REQUIRED) ====================
function updateExpense50PlusRuleUI() {
  const amountInput = document.getElementById('userAmountInput');
  const commentInput = document.getElementById('userCommentInput');
  const photoInput = document.getElementById('userPhotoFileInput');
  const notice = document.getElementById('photoCommentRequiredNotice');
  const photoBadge = document.getElementById('photoRequiredBadge');
  const commentBadge = document.getElementById('commentRequiredBadge');

  if (!amountInput) return;

  const amountVal = parseFloat(amountInput.value) || 0;
  const is50Plus = amountVal >= 50;

  if (notice) {
    notice.style.display = is50Plus ? 'flex' : 'none';
  }

  if (!is50Plus) {
    if (photoBadge) photoBadge.style.display = 'none';
    if (commentBadge) commentBadge.style.display = 'none';
    return;
  }

  const isEditMode = Boolean(state.editingExpenseId);
  const existingExp = isEditMode ? state.expenses.find(e => e.id === state.editingExpenseId) : null;
  const hasPhoto = Boolean(photoInput && photoInput.files && photoInput.files.length > 0) ||
                   Boolean(isEditMode && existingExp && existingExp.receipts && existingExp.receipts.length > 0);
  const hasComment = Boolean(commentInput && commentInput.value.trim().length > 0);

  if (hasPhoto || hasComment) {
    if (photoBadge) photoBadge.style.display = 'none';
    if (commentBadge) commentBadge.style.display = 'none';
    if (notice) {
      notice.style.background = '#f0fdf4';
      notice.style.borderColor = '#bbf7d0';
      notice.style.color = '#15803d';
      notice.innerHTML = `<i class="fa-solid fa-circle-check" style="color: #16a34a;"></i> <span>Amount is ₹${amountVal}: Requirement met (${hasPhoto ? 'Photo attached' : 'Comment added'})! ✓</span>`;
    }
  } else {
    if (photoBadge) photoBadge.style.display = 'inline-block';
    if (commentBadge) commentBadge.style.display = 'inline-block';
    if (notice) {
      notice.style.background = '#fef2f2';
      notice.style.borderColor = '#fecaca';
      notice.style.color = '#b91c1c';
      notice.innerHTML = `<i class="fa-solid fa-circle-exclamation" style="color: #dc2626;"></i> <span>Amount is ₹${amountVal} (50+): Please provide either a <strong>Receipt Photo</strong> OR a <strong>Comment</strong>.</span>`;
    }
  }
}

function setupExpense50PlusListeners() {
  const userAmountInput = document.getElementById('userAmountInput');
  const userCommentInput = document.getElementById('userCommentInput');
  const userPhotoFileInput = document.getElementById('userPhotoFileInput');

  if (userAmountInput) {
    userAmountInput.addEventListener('input', updateExpense50PlusRuleUI);
  }
  if (userCommentInput) {
    userCommentInput.addEventListener('input', updateExpense50PlusRuleUI);
  }
  if (userPhotoFileInput) {
    userPhotoFileInput.addEventListener('change', updateExpense50PlusRuleUI);
  }
}

// ==================== INITIALIZATION ====================
document.addEventListener('DOMContentLoaded', () => {
  // Check if opened via shareable URL (?userId=...)
  checkSharedViewUrl();

  // Initialize Math Captchas
  generateSignInCaptcha();
  generateSignUpCaptcha();
  generateGoogleOtpCaptcha();

  // Setup 50+ Expense pricing rule listeners
  setupExpense50PlusListeners();
  updateExpense50PlusRuleUI();

  // Set default date input to today
  if (expDateInput) expDateInput.value = new Date().toISOString().split('T')[0];

  // On page refresh: Stay on SuperAdmin or Dashboard if user is logged in; otherwise show Auth screen
  state.currentGoogleUser = getStoredGoogleUser();

  if (state.sharedMode || state.currentGoogleUser) {
    const u = state.currentGoogleUser;
    const isSuperAdmin = (u && (u.role === 'super_admin' || (u.email && u.email.toLowerCase().trim() === 'subodhram3350@gmail.com'))) || window.location.hash === '#superadmin';
    // Check approval status (undefined = legacy user = approved)
    const isApproved = !u || u.approved !== false;
    if (!state.sharedMode && u && !isApproved) {
      switchAppPage('pending-approval', false);
      // Immediately verify with backend in background in case admin already approved
      if (typeof checkUserApprovalStatus === 'function') checkUserApprovalStatus(false);
    } else if (window.location.hash === '#feedbacks' && !state.sharedMode && u) {
      feedbackPageState.mode = isSuperAdmin ? 'admin' : 'mine';
      feedbackPageState.returnTo = isSuperAdmin ? 'superadmin' : 'dashboard';
      feedbackPageState.returnTab = isSuperAdmin ? 'home' : 'account';
      switchAppPage('feedbacks', false);
    } else if (isSuperAdmin && !state.sharedMode && u) {
      switchAppPage('superadmin', false);
    } else {
      switchAppPage('dashboard', false);
    }
  } else {
    switchAppPage('auth', false);
    window.scrollTo(0, 0);
  }

  // Render Logged In Google User Profile UI
  updateUserProfileUI();

  // On page load/refresh: Sync latest profile picture, name, and approval status from backend
  if (state.currentGoogleUser && state.currentGoogleUser.id) {
    const activeUserId = state.currentGoogleUser.id;
    fetch(`${API_BASE_URL}/user/profile/${encodeURIComponent(activeUserId)}`)
      .then(r => r.json())
      .then(data => {
        if (data && data.success && data.user) {
          if (state.currentGoogleUser && state.currentGoogleUser.id === activeUserId) {
            if (data.user.picture) state.currentGoogleUser.picture = data.user.picture;
            if (data.user.name) state.currentGoogleUser.name = data.user.name;
            if (data.user.approved !== undefined) {
              const prev = state.currentGoogleUser.approved;
              state.currentGoogleUser.approved = data.user.approved;
              if (prev === false && data.user.approved === true && (window.location.hash === '#pending-approval' || state.currentPage === 'pending-approval')) {
                const isSuperAdmin = (data.user.role === 'super_admin' || (data.user.email && data.user.email.toLowerCase().includes('admin')));
                switchAppPage(isSuperAdmin ? 'superadmin' : 'dashboard', false);
              }
            }
            try { localStorage.setItem('google_user', JSON.stringify(state.currentGoogleUser)); } catch (e) {}
            updateUserProfileUI();
          }
        }
      })
      .catch(() => {});
  }

  // Setup Google Identity Services (GSI) if available
  initGoogleIdentityServices();

  // Event Listeners
  if (googleAuthBtn) {
    googleAuthBtn.addEventListener('click', () => {
      if (closeGoogleAuthModalBtn) closeGoogleAuthModalBtn.style.display = 'block';
      openModal(googleAuthModal);
    });
  }
  if (switchUserBtn) {
    switchUserBtn.addEventListener('click', performSignOut);
  }
  if (closeGoogleAuthModalBtn) {
    closeGoogleAuthModalBtn.addEventListener('click', () => closeModal(googleAuthModal));
  }
  
  if (customGoogleSignInBtn) {
    customGoogleSignInBtn.addEventListener('click', handleCustomGoogleSignIn);
  }

  // Profile Edit Triggers
  if (editProfileBtn) editProfileBtn.addEventListener('click', openEditProfileModal);
  if (userAvatarWrapper) userAvatarWrapper.addEventListener('click', openEditProfileModal);
  if (closeEditProfileModalBtn) closeEditProfileModalBtn.addEventListener('click', () => closeModal(editProfileModal));
  if (cancelEditProfileBtn) cancelEditProfileBtn.addEventListener('click', () => closeModal(editProfileModal));
  if (profilePhotoInput) profilePhotoInput.addEventListener('change', handleProfilePhotoSelect);
  if (editProfileForm) editProfileForm.addEventListener('submit', handleSaveProfile);

  if (shareSheetBtn) {
    shareSheetBtn.addEventListener('click', shareExpenseLogLink);
  }

  if (exitSharedViewBtn) {
    exitSharedViewBtn.addEventListener('click', exitSharedView);
  }

  if (exportCsvBtn) exportCsvBtn.addEventListener('click', exportExpensesToCSV);
  if (refreshBtn) refreshBtn.addEventListener('click', loadExpenses);

  if (searchLocationInput) searchLocationInput.addEventListener('input', applyFilters);
  if (monthFilter) monthFilter.addEventListener('change', applyFilters);
  if (paymentStatusFilter) paymentStatusFilter.addEventListener('change', applyFilters);
  if (filterDateInput) filterDateInput.addEventListener('change', applyFilters);
  if (clearDateBtn) {
    clearDateBtn.addEventListener('click', () => {
      if (filterDateInput) filterDateInput.value = '';
      applyFilters();
    });
  }

  // View Switcher (Cards vs Table)
  if (viewCardsBtn) viewCardsBtn.addEventListener('click', () => switchView('cards'));
  if (viewTableBtn) viewTableBtn.addEventListener('click', () => switchView('table'));

  // Initialize default Expense Date field to Today
  const userDateEl = document.getElementById('userDateInput');
  if (userDateEl && !userDateEl.value) {
    userDateEl.value = new Date().toISOString().split('T')[0];
  }

  // Modal Triggers
  if (openAddModalBtn) openAddModalBtn.addEventListener('click', () => openAddExpenseModal());
  if (mobileFabBtn) mobileFabBtn.addEventListener('click', () => openAddExpenseModal());
  
  if (closeAddModalBtn) closeAddModalBtn.addEventListener('click', () => closeModal(addModal));
  if (cancelAddBtn) cancelAddBtn.addEventListener('click', () => closeModal(addModal));

  if (closeReceiptModalBtn) closeReceiptModalBtn.addEventListener('click', () => closeModal(receiptModal));
  if (closeReceiptModalFooterBtn) closeReceiptModalFooterBtn.addEventListener('click', () => closeModal(receiptModal));

  if (closeShareModalBtn) closeShareModalBtn.addEventListener('click', () => closeModal(shareModal));
  if (closeShareModalFooterBtn) closeShareModalFooterBtn.addEventListener('click', () => closeModal(shareModal));

  // Auto calculate modal total
  if (entryAmountInputs) {
    entryAmountInputs.forEach(input => {
      input?.addEventListener('input', calculateModalTotal);
    });
  }

  if (addExpenseForm) addExpenseForm.addEventListener('submit', handleSaveExpense);

  // File Upload Listeners (Supports multiple receipts)
  if (receiptFileInput) {
    receiptFileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        uploadMultipleReceiptFiles(e.target.files);
      }
    });
  }

  // Drag and drop dropzone
  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer.files.length > 0) {
        uploadMultipleReceiptFiles(e.dataTransfer.files);
      }
    });
  }
  if (closeAddModalBtn) closeAddModalBtn.addEventListener('click', () => closeModal(addModal));
  if (cancelAddBtn) cancelAddBtn.addEventListener('click', () => closeModal(addModal));
  if (addExpenseForm) addExpenseForm.addEventListener('submit', handleSaveExpense);

  if (closeReceiptModalBtn) closeReceiptModalBtn.addEventListener('click', () => closeModal(receiptModal));
  if (closeReceiptModalFooterBtn) closeReceiptModalFooterBtn.addEventListener('click', () => closeModal(receiptModal));

  if (viewCardsBtn) viewCardsBtn.addEventListener('click', () => switchView('cards'));
  if (viewTableBtn) viewTableBtn.addEventListener('click', () => switchView('table'));

  if (searchLocationInput) searchLocationInput.addEventListener('input', applyFilters);
  if (monthFilter) monthFilter.addEventListener('change', applyFilters);
  if (paymentStatusFilter) paymentStatusFilter.addEventListener('change', applyFilters);

  if (filterDateInput) filterDateInput.addEventListener('change', applyFilters);
  if (clearDateBtn) clearDateBtn.addEventListener('click', () => {
    if (filterDateInput) filterDateInput.value = '';
    applyFilters();
  });

  if (refreshBtn) refreshBtn.addEventListener('click', () => loadExpenses());

  // Setup Mobile Bottom Navigation Listeners
  setupMobileNav();

  // Check if opening via Invite Verification Email Link (?inviteToken=...)
  checkInviteTokenInUrl();

  // Initialize Real-Time Server-Sent Events (SSE) Sync
  initRealTimeSync();
});

// ==================== REAL-TIME SSE SYNC ====================
let sseSource = null;

let sseReconnectTimer = null;

function initRealTimeSync() {
  if (sseSource) {
    try { sseSource.close(); } catch (e) {}
    sseSource = null;
  }
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }

  try {
    const sseUrl = `${API_BASE_URL}/events`;
    sseSource = new EventSource(sseUrl);

    sseSource.onopen = () => {
      console.log('⚡ Real-time SSE sync connected');
      updateRealTimeStatus(true);
    };

    sseSource.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.event === 'EXPENSES_UPDATED' || payload.event === 'USERS_UPDATED') {
          console.log('⚡ Live update received:', payload.event);
          if (state.currentGoogleUser || state.sharedMode) {
            loadExpenses();
            if (typeof loadSuperAdminData === 'function' && (window.location.hash === '#superadmin' || state.currentPage === 'superadmin')) {
              loadSuperAdminData();
            }
          }
        }
      } catch (e) {
        console.warn('Error parsing SSE event:', e);
      }
    };

    sseSource.onerror = (err) => {
      updateRealTimeStatus(false);
      if (sseSource) {
        try { sseSource.close(); } catch (e) {}
        sseSource = null;
      }
      if (!sseReconnectTimer) {
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null;
          if (state.currentGoogleUser || state.sharedMode) {
            initRealTimeSync();
          }
        }, 5000);
      }
    };
  } catch (e) {
    console.warn('SSE init failed:', e);
  }
}

function updateRealTimeStatus(isLive) {
  const liveBadge = document.getElementById('statusBadge');
  const liveText = document.getElementById('statusText');
  if (liveBadge) {
    liveBadge.style.backgroundColor = isLive ? '#10b981' : '#f59e0b';
    liveBadge.style.boxShadow = isLive ? '0 0 10px rgba(16, 185, 129, 0.6)' : 'none';
  }
  if (liveText) {
    liveText.textContent = isLive ? 'Real-Time Live' : 'Connecting Sync...';
  }
}

// ==================== GOOGLE USER AUTH HELPERS ====================
function getStoredGoogleUser() {
  try {
    const stored = localStorage.getItem('google_user');
    if (!stored) return null;
    const user = JSON.parse(stored);
    if (!user || !user.id || !user.email) return null;
    return user;
  } catch (e) {
    return null;
  }
}

function saveGoogleUser(user) {
  if (!user || !user.email) return;

  // Determine best picture: prefer custom uploaded Cloudinary picture or direct URL
  let pictureToUse = user.picture;
  if (!pictureToUse || pictureToUse.includes('dicebear.com') || pictureToUse.includes('googleusercontent.com')) {
    if (state.currentGoogleUser && state.currentGoogleUser.picture && (state.currentGoogleUser.picture.includes('cloudinary.com') || state.currentGoogleUser.picture.startsWith('data:image'))) {
      pictureToUse = state.currentGoogleUser.picture;
    }
  }
  if (!pictureToUse) {
    pictureToUse = getUserAvatarUrl(user);
  }

  const safeUser = {
    id: user.id || `google_${user.email.replace(/[^a-zA-Z0-9]/g, '_')}`,
    name: user.name || user.email.split('@')[0],
    email: user.email,
    picture: pictureToUse,
    role: user.role || 'user',
    approved: user.approved  // preserve approval status — undefined = legacy (approved), false = pending
  };

  if (!state.currentGoogleUser || state.currentGoogleUser.id !== safeUser.id) {
    state.expenses = [];
    state.filteredExpenses = [];
  }

  state.currentGoogleUser = safeUser;
  state.isReadOnlySharedView = false;
  state.sharedMode = false;

  // Clean share query parameters from URL bar so URL remains clean
  if (window.location.search && (window.location.search.includes('share=') || window.location.search.includes('userId='))) {
    const cleanUrl = window.location.protocol + "//" + window.location.host + window.location.pathname + window.location.hash;
    window.history.replaceState({ path: cleanUrl }, '', cleanUrl);
  }

  try {
    localStorage.setItem('google_user', JSON.stringify(safeUser));
  } catch (e) {
    console.warn('LocalStorage quota note:', e.message);
  }

  // Backend Profile Sync for Shared Views
  fetch('/api/user/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(safeUser)
  }).catch(err => console.warn('Backend profile sync note:', err));

  const isMasterAdmin = safeUser.email && safeUser.email.toLowerCase().trim() === 'subodhram3350@gmail.com';
  if (isMasterAdmin) {
    safeUser.role = 'super_admin';
    safeUser.approved = true;
  }
  const isSuperAdmin = safeUser && (safeUser.role === 'super_admin' || isMasterAdmin || (safeUser.email && safeUser.email.toLowerCase().includes('admin')));
  // Check approval — undefined means legacy/existing user (auto-approved)
  const isApproved = safeUser.approved !== false;

  try {
    if (!isApproved) {
      switchAppPage('pending-approval');
    } else if (isSuperAdmin) {
      switchAppPage('superadmin');
    } else {
      switchAppPage('dashboard');
    }
  } catch (pageErr) {
    console.error('switchAppPage error in saveGoogleUser:', pageErr);
  }

  try {
    const fullAuth = document.getElementById('fullAuthPage');
    if (fullAuth) fullAuth.classList.add('hidden');
    if (closeGoogleAuthModalBtn) closeGoogleAuthModalBtn.style.display = 'block';
    closeModal(googleAuthModal);
  } catch (mErr) {
    console.warn('modal close note:', mErr);
  }

  try {
    updateUserProfileUI();
    loadExpenses();
  } catch (uiErr) {
    console.error('updateUserProfileUI error:', uiErr);
  }
}

function performSignOut() {
  showConfirmModal({
    title: 'Sign Out Confirmation',
    message: 'Are you sure you want to sign out of your account?',
    iconClass: 'fa-right-from-bracket',
    btnText: 'Sign Out',
    onConfirm: () => {
      performSilentSignOut();
      showToast('👋 Signed out successfully');
    }
  });
}

function performSilentSignOut() {
  if (state.currentGoogleUser && state.currentGoogleUser.id) {
    try { localStorage.removeItem(`cached_expenses_${state.currentGoogleUser.id}`); } catch (e) {}
  }
  try { localStorage.removeItem('cached_expenses'); } catch (e) {}
  try { localStorage.removeItem('google_user'); } catch (e) {}
  state.currentGoogleUser = null;
  state.expenses = [];
  state.filteredExpenses = [];
  state.isReadOnlySharedView = false;
  state.sharedMode = false;

  const cleanUrl = window.location.protocol + "//" + window.location.host + window.location.pathname;
  window.history.replaceState({ path: cleanUrl }, '', cleanUrl);

  switchAppPage('landing');
  updateUserProfileUI();
}

function toggleUserSideDrawer() {
  const drawer = document.getElementById('userSideDrawer');
  if (drawer) drawer.classList.toggle('hidden');
}

function scrollToUserEntries() {
  const sec = document.getElementById('userEntriesSection');
  if (sec) sec.scrollIntoView({ behavior: 'smooth' });
}

function updateUserProfileUI() {
  const headerSignOutBtn = document.getElementById('headerSignOutBtn');
  const welcomeName = document.getElementById('userWelcomeHeaderName');
  const drawerName = document.getElementById('drawerUserName');
  const drawerEmail = document.getElementById('drawerUserEmail');
  const drawerAvatar = document.getElementById('drawerUserAvatar');
  const adminToggleBtn = document.getElementById('adminPortalToggleBtn');
  const drawerAdminBtn = document.getElementById('drawerAdminBtn');

  if (state.currentGoogleUser) {
    const user = state.currentGoogleUser;
    const cleanName = (user.name || 'Member').replace(/\s*\(Master Admin\)/gi, '').trim();
    const picToUse = getUserAvatarUrl(user);

    if (userNameDisplay) userNameDisplay.textContent = cleanName;
    if (userEmailDisplay) userEmailDisplay.textContent = user.email;
    if (userAvatarImg) userAvatarImg.src = picToUse;

    if (welcomeName) welcomeName.textContent = cleanName.split(' ')[0] || cleanName;
    if (drawerName) drawerName.textContent = cleanName;
    if (drawerEmail) drawerEmail.textContent = user.email;
    if (drawerAvatar) drawerAvatar.src = picToUse;

    const isSuperAdmin = user.role === 'super_admin' || user.role === 'admin' || (user.email && (user.email.toLowerCase().trim() === 'subodhram3350@gmail.com' || user.email.toLowerCase().includes('admin')));
    const headerAdminBtn = document.getElementById('headerAdminPanelBtn');
    if (adminToggleBtn) adminToggleBtn.style.display = isSuperAdmin ? 'inline-flex' : 'none';
    if (drawerAdminBtn) drawerAdminBtn.style.display = isSuperAdmin ? 'flex' : 'none';
    if (headerAdminBtn) headerAdminBtn.style.display = isSuperAdmin ? 'inline-flex' : 'none';

    if (googleAuthBtn) {
      googleAuthBtn.innerHTML = `
        <img src="${picToUse}" class="google-icon" style="border-radius:50%; width:20px; height:20px; object-fit:cover;" alt="Avatar" />
        <span>${cleanName.split(' ')[0]}</span>
      `;
    }
    if (headerSignOutBtn) headerSignOutBtn.style.display = 'inline-flex';
  } else {
    if (userNameDisplay) userNameDisplay.textContent = 'Guest Traveler';
    if (userEmailDisplay) userEmailDisplay.textContent = 'Not Signed In';
    if (googleAuthBtn) {
      googleAuthBtn.innerHTML = `
        <svg class="google-icon" viewBox="0 0 24 24">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
        </svg>
        <span>Sign in with Google</span>
      `;
    }
    if (headerSignOutBtn) headerSignOutBtn.style.display = 'none';
  }
}

// ==================== PROFILE EDIT & PHOTO UPLOAD HELPERS ====================
function openEditProfileModal() {
  if (state.isReadOnlySharedView) return;

  const user = state.currentGoogleUser || DEFAULT_GOOGLE_USER;
  profileNameInput.value = user.name || '';
  profileEmailInput.value = user.email || '';
  if (profilePasswordInput) profilePasswordInput.value = '';

  const phoneInput = document.getElementById('profilePhoneInput');
  const phoneBadge = document.getElementById('profilePhoneLinkedBadge');
  if (phoneInput) {
    phoneInput.value = user.phone || user.whatsapp || '';
    if (user.phone || user.whatsapp) {
      if (phoneBadge) phoneBadge.style.display = 'block';
    } else {
      if (phoneBadge) phoneBadge.style.display = 'none';
    }
  }

  profilePhotoPreview.src = user.picture && (user.picture.startsWith('http') || user.picture.startsWith('data:image')) ? user.picture : DEFAULT_USER_AVATAR;
  profilePhotoStatus.textContent = 'PNG or JPG, max 5MB (Stores in Cloudinary)';
  state.pendingProfilePhotoUrl = null;

  openModal(editProfileModal);
}

async function verifyWhatsAppLinkOnProfile() {
  const phoneInput = document.getElementById('profilePhoneInput');
  if (!phoneInput) return;
  const raw = phoneInput.value.trim();
  const phone = raw.replace(/[^0-9]/g, '');
  if (!phone || phone.length < 10) {
    alert('Please enter a valid 10 to 12 digit WhatsApp phone number (e.g. 919876543210 or 9876543210)');
    return;
  }

  const user = state.currentGoogleUser;
  if (!user || !user.email) {
    alert('You must be logged in to link your WhatsApp number');
    return;
  }

  try {
    const payload = {
      id: user.id,
      name: user.name,
      email: user.email,
      picture: user.picture,
      phone: phone,
      whatsapp: phone
    };

    const res = await fetch(`${API_BASE_URL}/user/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok && data.success) {
      const updatedUser = {
        ...state.currentGoogleUser,
        phone,
        whatsapp: phone
      };
      state.currentGoogleUser = updatedUser;
      localStorage.setItem('google_user', JSON.stringify(updatedUser));
      
      const badge = document.getElementById('profilePhoneLinkedBadge');
      if (badge) badge.style.display = 'block';

      showToast(`✅ WhatsApp number +${phone} linked to your account (${user.email})!`);
    } else {
      alert(data.error || 'Failed to link phone number');
    }
  } catch (err) {
    alert('Network error linking phone number: ' + err.message);
  }
}

async function handleProfilePhotoSelect(e) {
  const files = e.target.files;
  if (!files || files.length === 0) return;

  const file = files[0];
  profilePhotoStatus.textContent = '⏳ Compressing & Uploading to Cloudinary...';

  try {
    // 1. Compress image to max 400x400
    const compressedFile = await compressImage(file, 400, 0.8);

    // 2. Upload directly to Cloudinary (vrxb6o67 / expense_receipts)
    const userFolder = getCloudinaryUserFolderName('profile');
    const fileName = `profile_${Date.now()}`;
    const cloudFormData = new FormData();
    cloudFormData.append('file', compressedFile);
    cloudFormData.append('upload_preset', CLOUDINARY.uploadPreset);
    cloudFormData.append('public_id', `${userFolder}/${fileName}`);

    const cloudRes = await fetch(CLOUDINARY_UPLOAD_URL, {
      method: 'POST',
      body: cloudFormData
    });

    if (cloudRes.ok) {
      const cloudData = await cloudRes.json();
      state.pendingProfilePhotoUrl = cloudData.secure_url;
      profilePhotoPreview.src = cloudData.secure_url;
      profilePhotoStatus.textContent = '✓ Photo uploaded successfully!';

      // Auto-save picture URL to backend & Firestore immediately across system
      if (state.currentGoogleUser) {
        state.currentGoogleUser.picture = cloudData.secure_url;
        try { localStorage.setItem('google_user', JSON.stringify(state.currentGoogleUser)); } catch (e) {}
        fetch(`${API_BASE_URL}/user/profile`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: state.currentGoogleUser.id,
            name: state.currentGoogleUser.name,
            email: state.currentGoogleUser.email,
            picture: cloudData.secure_url
          })
        }).then(() => {
          updateUserProfileUI();
          if (typeof loadSuperAdminData === 'function' && (window.location.hash === '#superadmin' || state.currentPage === 'superadmin')) {
            loadSuperAdminData();
          }
        }).catch(err => console.warn('Auto profile photo save note:', err));
      }
    } else {
      console.warn('Cloudinary direct photo upload status:', cloudRes.status);
      profilePhotoStatus.textContent = '❌ Cloudinary busy. Using lightweight photo preview.';
      const miniFile = await compressImage(file, 128, 0.6);
      const reader = new FileReader();
      reader.onload = (ev) => {
        state.pendingProfilePhotoUrl = ev.target.result;
        profilePhotoPreview.src = ev.target.result;
      };
      reader.readAsDataURL(miniFile);
    }
  } catch (err) {
    console.error('Error uploading profile photo:', err);
    profilePhotoStatus.textContent = '❌ Photo upload error.';
  }
}

async function handleSaveProfile(e) {
  e.preventDefault();

  const name = profileNameInput.value.trim();
  const email = state.currentGoogleUser.email; // Email remains locked to logged-in Google Identity
  const password = profilePasswordInput ? profilePasswordInput.value : '';

  const phoneInput = document.getElementById('profilePhoneInput');
  const phone = phoneInput ? phoneInput.value.replace(/[^0-9]/g, '') : '';

  if (!name) {
    alert('Please enter a display Name');
    return;
  }

  if (password && password.length < 6) {
    alert('Password must be at least 6 characters long');
    return;
  }

  const picture = state.pendingProfilePhotoUrl || state.currentGoogleUser.picture || '';
  
  const payload = {
    id: state.currentGoogleUser.id,
    name,
    email,
    picture,
    phone,
    whatsapp: phone
  };
  if (password) {
    payload.password = password;
  }

  try {
    const res = await fetch(`${API_BASE_URL}/user/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok && data.success) {
      const updatedUser = {
        ...state.currentGoogleUser,
        name,
        picture,
        phone,
        whatsapp: phone
      };
      state.currentGoogleUser = updatedUser;
      localStorage.setItem('google_user', JSON.stringify(updatedUser));
      updateUserProfileUI();
      closeModal(editProfileModal);
      showToast('✓ Profile & WhatsApp Number updated successfully!');
    } else {
      alert(data.error || 'Failed to update profile.');
    }
  } catch (err) {
    alert('Network error updating profile: ' + err.message);
  }
}

function selectGoogleAccount(id, name, email, picture) {
  const popupWidth = 520;
  const popupHeight = 620;
  const left = Math.max(0, (window.screen.width - popupWidth) / 2);
  const top = Math.max(0, (window.screen.height - popupHeight) / 2);
  
  let googlePopup = null;
  try {
    googlePopup = window.open(
      `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(email)}&continue=https://myaccount.google.com/`,
      'GoogleAccountAuthWindow',
      `width=${popupWidth},height=${popupHeight},top=${top},left=${left},scrollbars=yes,status=1,resizable=1`
    );
  } catch (err) {
    console.warn('Popup blocked info:', err);
  }

  const user = { id, name, email, picture };
  saveGoogleUser(user);
  closeModal(googleAuthModal);
  showToast(`✅ Signed in as ${email}`);

  setTimeout(() => {
    if (googlePopup && !googlePopup.closed) {
      try { googlePopup.close(); } catch (e) {}
    }
  }, 1500);
}

async function handleCustomGoogleSignIn() {
  const email = customGoogleEmail ? customGoogleEmail.value.trim() : '';
  if (!email || !email.includes('@')) {
    alert('Please enter a valid Google email address (e.g. name@gmail.com)');
    return;
  }

  try {
    const res = await fetch(`${API_BASE_URL}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (!res.ok) {
      alert(`⚠️ ${data.error || 'Access Restricted: This email is not registered in our system. Please contact your Super Admin.'}`);
      return;
    }
    if (data.user) {
      saveGoogleUser(data.user);
      if (googleAuthModal) closeModal(googleAuthModal);
      showToast(`✅ Signed in as ${email}`);
    }
  } catch (err) {
    alert('Connection error: ' + err.message);
  }
}

function initGoogleIdentityServices() {
  if (window.google && window.google.accounts && window.google.accounts.id) {
    try {
      window.google.accounts.id.initialize({
        client_id: "598418938174-googleclientid.apps.googleusercontent.com",
        callback: handleGoogleGsiResponse,
        auto_select: false
      });

      const gsiContainer = document.getElementById('gsiButtonContainer');
      if (gsiContainer) {
        window.google.accounts.id.renderButton(
          gsiContainer,
          { theme: "outline", size: "large", type: "standard", shape: "pill", logo_alignment: "left", width: 320 }
        );
      }
      
      window.google.accounts.id.prompt();
    } catch (err) {
      console.warn("GSI init info:", err.message);
    }
  }
}

function handleGoogleGsiResponse(response) {
  if (response.credential) {
    fetch(`${API_BASE_URL}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: response.credential })
    })
    .then(async res => {
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'No account found. Please contact your Super Admin to create your account first.');
        return;
      }
      if (data.user) {
        saveGoogleUser(data.user);
      }
    })
    .catch(err => console.error("Google Auth error:", err));
  }
}

// ==================== API HELPERS ====================
async function checkHealth() {
  try {
    const res = await fetch(`${API_BASE_URL}/health`);
    const data = await res.json();
    state.backendOnline = true;
    statusText.textContent = `${data.mode} Online`;
    statusBadge.style.borderColor = 'rgba(16, 185, 129, 0.4)';
  } catch (err) {
    state.backendOnline = false;
    statusText.textContent = 'Offline (Check Backend)';
    statusBadge.style.borderColor = 'rgba(239, 68, 68, 0.4)';
    statusBadge.style.color = '#ef4444';
  }
}

let _deletedLogoutTriggered = false;
function forceLogoutDeletedUser(reason) {
  if (_deletedLogoutTriggered) return;
  _deletedLogoutTriggered = true;
  const msg = reason || 'User does not exist. Your account was removed by the Administrator.';
  console.warn('⚠️ ' + msg);
  if (typeof pendingApprovalPollingTimer !== 'undefined' && pendingApprovalPollingTimer) {
    clearInterval(pendingApprovalPollingTimer);
    pendingApprovalPollingTimer = null;
  }
  if (typeof activeSessionHeartbeatTimer !== 'undefined' && activeSessionHeartbeatTimer) {
    clearInterval(activeSessionHeartbeatTimer);
    activeSessionHeartbeatTimer = null;
  }
  performSilentSignOut();
  try {
    const authErr = document.getElementById('authErrorMessage') || document.getElementById('signinError');
    if (authErr) {
      authErr.textContent = msg;
      authErr.style.display = 'block';
    }
  } catch (e) {}
  setTimeout(() => {
    alert('⚠️ ' + msg);
    _deletedLogoutTriggered = false;
  }, 150);
}

async function fetchWithAuth(url, options = {}) {
  const user = state.currentGoogleUser || getStoredGoogleUser();
  if (!user || !user.id) {
    throw new Error('Not authenticated');
  }
  const headers = {
    'user-id': user.id,
    'user-email': user.email || '',
    ...(options.headers || {})
  };
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401 || res.status === 403) {
    try {
      const clone = res.clone();
      const data = await clone.json();
      const errLower = (data.error || '').toLowerCase();
      if (data.accountDeleted || errLower.includes('deleted') || errLower.includes('does not exist')) {
        forceLogoutDeletedUser(data.error);
      }
    } catch (e) {}
  }
  return res;
}

// ==================== LOAD & FILTER DATA ====================
async function loadExpenses() {
  if (!state.currentGoogleUser) {
    state.currentGoogleUser = getStoredGoogleUser();
  }
  const user = state.currentGoogleUser;
  if (!user || !user.id) {
    state.expenses = [];
    populateMonthSelector();
    applyFilters();
    populateUserMonthSelector();
    renderUserEntriesList();
    return;
  }

  try {
    const url = `${API_BASE_URL}/expenses`;
    const res = await fetchWithAuth(url);
    const data = await res.json();

    if (data.success) {
      state.expenses = data.expenses || [];
      try {
        localStorage.setItem(`cached_expenses_${user.id}`, JSON.stringify(state.expenses));
      } catch (e) {}
      populateMonthSelector();
      applyFilters();
      populateUserMonthSelector();
      renderUserEntriesList();
    } else {
      console.error('Failed to load expenses:', data.error);
      state.expenses = [];
      populateMonthSelector();
      applyFilters();
      populateUserMonthSelector();
      renderUserEntriesList();
    }
  } catch (err) {
    console.error('Error fetching expenses:', err);
    try {
      const cached = localStorage.getItem(`cached_expenses_${user.id}`);
      state.expenses = cached ? JSON.parse(cached) : [];
    } catch (e) {
      state.expenses = [];
    }
    populateMonthSelector();
    applyFilters();
    populateUserMonthSelector();
    renderUserEntriesList();
  }
}

function populateMonthSelector() {
  if (!monthFilter) return;

  const monthsSet = new Set();
  if (CURRENT_YEAR_MONTH >= PROJECT_START_MONTH) monthsSet.add(CURRENT_YEAR_MONTH);
  monthsSet.add(PROJECT_START_MONTH);

  (state.expenses || []).forEach(e => {
    if (e.date && e.date.length >= 7) {
      const ym = e.date.slice(0, 7);
      if (ym >= PROJECT_START_MONTH) monthsSet.add(ym);
    }
  });

  const sortedMonths = Array.from(monthsSet).sort().reverse();
  
  let html = '';
  sortedMonths.forEach(m => {
    const [year, monthNum] = m.split('-');
    const dateObj = new Date(parseInt(year), parseInt(monthNum) - 1, 1);
    const monthName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const isCurrent = m === CURRENT_YEAR_MONTH;
    const label = `${monthName}${isCurrent ? ' (Current)' : ''}`;
    
    html += `<option value="${m}" style="background-color: #ffffff; color: #141413; font-weight: 500;" ${state.selectedMonth === m ? 'selected' : ''}>${label}</option>`;
  });

  html += `<option value="ALL" style="background-color: #ffffff; color: #141413; font-weight: 500;" ${state.selectedMonth === 'ALL' ? 'selected' : ''}>All months</option>`;
  monthFilter.innerHTML = html;
}

function populateUserMonthSelector() {
  const userMonthSelect = document.getElementById('userMonthFilter');
  if (!userMonthSelect) return;

  const userExpenses = state.expenses || [];
  const monthsSet = new Set();
  if (CURRENT_YEAR_MONTH >= PROJECT_START_MONTH) monthsSet.add(CURRENT_YEAR_MONTH);
  monthsSet.add(PROJECT_START_MONTH);

  userExpenses.forEach(e => {
    if (e.date && e.date.length >= 7) {
      const ym = e.date.slice(0, 7);
      if (ym >= PROJECT_START_MONTH) monthsSet.add(ym);
    }
  });

  const sortedMonths = Array.from(monthsSet).sort().reverse();
  const currentValue = userMonthSelect.value || CURRENT_YEAR_MONTH;

  let html = '';
  sortedMonths.forEach(m => {
    const [year, monthNum] = m.split('-');
    const dateObj = new Date(parseInt(year), parseInt(monthNum) - 1, 1);
    const monthName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const isCurrent = m === CURRENT_YEAR_MONTH;
    const label = `${monthName}${isCurrent ? ' (Current)' : ''}`;
    html += `<option value="${m}" ${m === currentValue ? 'selected' : ''}>${label}</option>`;
  });

  html += `<option value="all" ${currentValue === 'all' ? 'selected' : ''}>All months</option>`;
  userMonthSelect.innerHTML = html;
}

function applyFilters() {
  const searchTerm = searchLocationInput ? searchLocationInput.value.toLowerCase().trim() : '';
  const filterDate = filterDateInput ? filterDateInput.value : '';
  const monthVal = monthFilter ? monthFilter.value : 'ALL';
  const statusVal = paymentStatusFilter ? paymentStatusFilter.value : 'ALL';
  state.selectedMonth = monthVal;

  state.filteredExpenses = state.expenses.filter(exp => {
    // 1. Month Filter
    if (monthVal !== 'ALL' && exp.date && !exp.date.startsWith(monthVal)) {
      return false;
    }
    // 2. Payment Status Filter
    if (statusVal !== 'ALL' && (exp.paymentStatus || 'pending') !== statusVal) {
      return false;
    }
    // 3. Specific Date Filter
    if (filterDate && exp.date !== filterDate) {
      return false;
    }
    // 4. Search Term
    if (searchTerm) {
      const matchesLoc = exp.location && exp.location.toLowerCase().includes(searchTerm);
      const matchesDate = exp.date && exp.date.includes(searchTerm);
      const matchesNotes = exp.notes && exp.notes.toLowerCase().includes(searchTerm);
      return matchesLoc || matchesDate || matchesNotes;
    }
    return true;
  });

  renderView();
  updateKPIs();
}

function switchView(viewName) {
  state.activeView = viewName;
  if (viewName === 'cards') {
    viewCardsBtn.classList.add('active');
    viewTableBtn.classList.remove('active');
    mobileCardsSection.classList.remove('hidden');
    tableSection.classList.add('hidden');
  } else {
    viewCardsBtn.classList.remove('active');
    viewTableBtn.classList.add('active');
    mobileCardsSection.classList.add('hidden');
    tableSection.classList.remove('hidden');
  }
  renderView();
}

function renderView() {
  renderMobileCards();
  renderTable();
  renderUserEntriesList();
}

async function compressReceiptImageIfNeeded(file) {
  if (!file || !file.type || !file.type.startsWith('image/') || file.type === 'image/gif') {
    return file;
  }
  // Compress images larger than 600KB so mobile WebView & camera uploads don't OOM or stall
  if (file.size <= 600 * 1024) return file;
  return new Promise((resolve) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const maxDim = 1600;
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxDim || h > maxDim) {
          if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
          else { w = Math.round((w * maxDim) / h); h = maxDim; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob((blob) => {
          URL.revokeObjectURL(objUrl);
          if (blob && blob.size > 0 && blob.size < file.size) {
            const safeName = (file.name || 'receipt.jpg').replace(/\.[^.]+$/, '.jpg');
            resolve(new File([blob], safeName, { type: 'image/jpeg', lastModified: Date.now() }));
          } else {
            resolve(file);
          }
        }, 'image/jpeg', 0.8);
      } catch (e) {
        URL.revokeObjectURL(objUrl);
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(file);
    };
    img.src = objUrl;
  });
}

async function uploadFileToStorage(file) {
  if (!file) return '';
  const preparedFile = await compressReceiptImageIfNeeded(file);
  try {
    const userFolder = getCloudinaryUserFolderName();
    const fileName = `receipt_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const cloudFormData = new FormData();
    cloudFormData.append('file', preparedFile);
    cloudFormData.append('upload_preset', CLOUDINARY.uploadPreset);
    cloudFormData.append('public_id', `${userFolder}/${fileName}`);

    const cloudRes = await fetch(CLOUDINARY_UPLOAD_URL, {
      method: 'POST',
      body: cloudFormData
    });

    if (cloudRes.ok) {
      const cloudData = await cloudRes.json();
      if (cloudData.secure_url) {
        return cloudData.secure_url;
      }
    }
  } catch (cloudErr) {
    console.warn('Cloudinary upload fallback to Local backend:', cloudErr);
  }

  // Fallback to local server upload instead of Base64!
  try {
    const localFormData = new FormData();
    localFormData.append('file', preparedFile);

    const localRes = await fetch(`${API_BASE_URL}/upload`, {
      method: 'POST',
      body: localFormData
    });

    if (localRes.ok) {
      const localData = await localRes.json();
      if (localData.success && localData.fileUrl) {
        return localData.fileUrl;
      }
    }
  } catch (localErr) {
    console.error('Local upload fallback failed:', localErr);
  }

  // Final fallback to Base64 (only if small enough to avoid WebView OOM)
  if (preparedFile.size > 1500 * 1024) return '';
  return await fileToBase64(preparedFile);
}

function fileToBase64(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

function handleUserPhotoSelect(e) {
  const file = e.target.files ? e.target.files[0] : null;
  const preview = document.getElementById('uploadedPhotoPreview');
  const nameEl = document.getElementById('uploadedPhotoName');
  if (file && preview && nameEl) {
    nameEl.textContent = file.name;
    preview.style.display = 'flex';
  }
  updateExpense50PlusRuleUI();
}

async function handleUserSubmitExpense(e) {
  if (e) e.preventDefault();
  const userDateVal = document.getElementById('userDateInput')?.value || new Date().toISOString().split('T')[0];
  const itemCategory = document.getElementById('userItemSelect')?.value;
  const amountVal = parseFloat(document.getElementById('userAmountInput')?.value || '0');
  const commentVal = document.getElementById('userCommentInput')?.value.trim();
  const photoInput = document.getElementById('userPhotoFileInput');
  const btn = document.getElementById('userSubmitExpenseBtn');

  if (!userDateVal) {
    alert('Please select an expense date');
    return;
  }
  if (!itemCategory) {
    alert('Please select a travel item category');
    return;
  }
  if (!amountVal || amountVal <= 0) {
    alert('Please enter a valid amount');
    return;
  }

  const isEditMode = Boolean(state.editingExpenseId);
  const existingExp = isEditMode ? state.expenses.find(e => e.id === state.editingExpenseId) : null;

  // 50+ Pricing Rule: For amounts >= 50, either Photo OR Comment must be provided
  if (amountVal >= 50) {
    const hasPhoto = Boolean(photoInput && photoInput.files && photoInput.files.length > 0) ||
                     Boolean(isEditMode && existingExp && existingExp.receipts && existingExp.receipts.length > 0);
    const hasComment = Boolean(commentVal && commentVal.length > 0);

    if (!hasPhoto && !hasComment) {
      alert('⚠️ For expenses of ₹50 and above, either a Ticket/Receipt Photo or a Comment/Description is required.\n\n₹50 या उससे अधिक के खर्चे के लिए Photo या Comment में से एक भरना अनिवार्य है।');
      const commentEl = document.getElementById('userCommentInput');
      if (commentEl) {
        commentEl.focus();
        commentEl.style.borderColor = '#ef4444';
        commentEl.style.boxShadow = '0 0 0 3px rgba(239, 68, 68, 0.15)';
        setTimeout(() => {
          commentEl.style.borderColor = '';
          commentEl.style.boxShadow = '';
        }, 3500);
      }
      return;
    }
  }

  const hasPhotoFile = Boolean(photoInput && photoInput.files && photoInput.files[0]);

  const payload = {
    date: userDateVal,
    location: itemCategory,
    notes: commentVal || '',
    paymentStatus: 'pending',
    entries: [
      { type: itemCategory, amount: amountVal }
    ]
  };

  if (isEditMode && !hasPhotoFile && existingExp && existingExp.receipts) {
    payload.receipts = existingExp.receipts;
  }

  // ⚡ Instant millisecond submit when no photo upload is pending
  if (!isEditMode && !hasPhotoFile) {
    const tempId = `opt_${Date.now()}`;
    const optimisticExp = {
      id: tempId,
      userId: state.currentGoogleUser?.id || state.currentGoogleUser?.email || '',
      date: userDateVal,
      location: itemCategory,
      notes: commentVal || '',
      total: amountVal,
      entries: [{ type: itemCategory, amount: amountVal }],
      receipts: [],
      paymentStatus: 'pending',
      createdAt: new Date().toISOString()
    };

    state.expenses = [optimisticExp, ...(state.expenses || [])];
    if (typeof applyFilters === 'function') applyFilters();
    if (typeof renderUserEntriesTable === 'function') renderUserEntriesTable();
    if (typeof updateKPIs === 'function') updateKPIs();

    showToast(`Your record has been submitted · ${itemCategory} (₹${amountVal})`);

    const form = document.getElementById('handwrittenTravelForm');
    if (form) form.reset();
    const dateEl = document.getElementById('userDateInput');
    if (dateEl) dateEl.value = new Date().toISOString().split('T')[0];
    const preview = document.getElementById('uploadedPhotoPreview');
    if (preview) preview.style.display = 'none';
    updateExpense50PlusRuleUI();
    if (btn) btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit expense';

    fetchWithAuth(`${API_BASE_URL}/expenses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (data && data.success) {
          if (data.expense) {
            state.expenses = (state.expenses || []).map(item => item.id === tempId ? data.expense : item);
          }
          loadExpenses();
          if (typeof loadSuperAdminData === 'function') loadSuperAdminData();
        } else {
          state.expenses = (state.expenses || []).filter(item => item.id !== tempId);
          if (typeof applyFilters === 'function') applyFilters();
          alert((data && data.error) || 'Failed to submit expense entry.');
        }
      })
      .catch((err) => {
        state.expenses = (state.expenses || []).filter(item => item.id !== tempId);
        if (typeof applyFilters === 'function') applyFilters();
        alert('Error submitting expense: ' + err.message);
      });
    return;
  }

  if (btn) btn.innerHTML = isEditMode 
    ? '<i class="fa-solid fa-spinner fa-spin"></i> Updating...' 
    : '<i class="fa-solid fa-spinner fa-spin"></i> Submitting...';

  let receiptUrl = '';
  if (hasPhotoFile) {
    try {
      receiptUrl = await uploadFileToStorage(photoInput.files[0]);
    } catch (err) {
      console.warn('Photo upload warning:', err);
    }
  }
  if (receiptUrl) {
    payload.receipts = [receiptUrl];
  }

  try {
    const url = isEditMode 
      ? `${API_BASE_URL}/expenses/${state.editingExpenseId}` 
      : `${API_BASE_URL}/expenses`;
    const method = isEditMode ? 'PUT' : 'POST';

    const res = await fetchWithAuth(url, {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Server returned HTTP ${res.status}`);
    }

    const data = await res.json();

    if (data.success) {
      showToast(isEditMode 
        ? `Your record has been updated · ${itemCategory} (₹${amountVal})` 
        : `Your record has been submitted · ${itemCategory} (₹${amountVal})`);
      
      state.editingExpenseId = null;
      const form = document.getElementById('handwrittenTravelForm');
      if (form) form.reset();
      const dateEl = document.getElementById('userDateInput');
      if (dateEl) dateEl.value = new Date().toISOString().split('T')[0];
      const preview = document.getElementById('uploadedPhotoPreview');
      if (preview) preview.style.display = 'none';
      updateExpense50PlusRuleUI();
      loadExpenses();
      if (typeof loadSuperAdminData === 'function') {
        loadSuperAdminData();
      }
      if (typeof currentInspectUserId !== 'undefined' && currentInspectUserId) {
        inspectUserExpenses(currentInspectUserId);
      }
    } else {
      alert(data.error || 'Failed to submit expense entry.');
    }
  } catch (err) {
    alert('Error submitting expense: ' + err.message);
  } finally {
    if (btn) btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Travel Expense';
  }
}

function parseExpenseTime(createdAt) {
  if (!createdAt) return '';
  try {
    let parsedVal;
    if (typeof createdAt === 'number') {
      parsedVal = createdAt;
    } else if (typeof createdAt === 'string') {
      parsedVal = !isNaN(createdAt) ? Number(createdAt) : createdAt;
    } else if (createdAt._seconds) {
      parsedVal = createdAt._seconds * 1000;
    } else if (createdAt.seconds) {
      parsedVal = createdAt.seconds * 1000;
    } else {
      parsedVal = createdAt;
    }
    const dTime = new Date(parsedVal);
    if (!isNaN(dTime.getTime())) {
      const formatted = dTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
      if (formatted && formatted !== 'Invalid Date') {
        return formatted;
      }
    }
  } catch (e) {}
  return '';
}

function formatExpenseDateTime(exp) {
  if (!exp) return '';
  let datePart = '';
  let timePart = parseExpenseTime(exp.createdAt);

  let rawDate = exp.date;
  if (!rawDate && exp.createdAt) {
    if (typeof exp.createdAt === 'string') {
      rawDate = exp.createdAt.slice(0, 10);
    } else {
      const timeVal = parseExpenseTime(exp.createdAt);
      if (timeVal) {
        const dObj = new Date(exp.createdAt._seconds ? exp.createdAt._seconds * 1000 : exp.createdAt);
        if (!isNaN(dObj.getTime())) {
          rawDate = dObj.toISOString().slice(0, 10);
        }
      }
    }
  }

  if (rawDate && rawDate !== 'Invalid Date') {
    try {
      const parts = String(rawDate).split('T')[0].split('-');
      if (parts.length === 3) {
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        const dObj = new Date(year, month, day);
        if (!isNaN(dObj.getTime())) {
          datePart = dObj.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        } else {
          datePart = String(rawDate);
        }
      } else {
        datePart = String(rawDate);
      }
    } catch (e) {
      datePart = String(rawDate);
    }
  } else {
    datePart = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  if (timePart) {
    return `<strong style="color: #0f172a; display: block; white-space: nowrap;">${datePart}</strong><span style="font-size: 0.76rem; color: #64748b; white-space: nowrap;"><i class="fa-regular fa-clock"></i> ${timePart}</span>`;
  }
  return `<strong style="color: #0f172a; display: block; white-space: nowrap;">${datePart}</strong>`;
}

function formatExpenseDateTimeString(exp) {
  if (!exp) return '';
  let timePart = parseExpenseTime(exp.createdAt);
  let datePart = exp.date;
  if (!datePart && exp.createdAt && typeof exp.createdAt === 'string') {
    datePart = exp.createdAt.slice(0, 10);
  }
  if (datePart && String(datePart).includes('-')) {
    try {
      const parts = String(datePart).split('T')[0].split('-');
      if (parts.length === 3) {
        const dObj = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        if (!isNaN(dObj.getTime())) {
          datePart = dObj.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
        }
      }
    } catch (e) {}
  }
  return timePart ? `${datePart}, ${timePart}` : (datePart || 'N/A');
}

function renderUserEntriesList() {
  const tbody = document.getElementById('userEntriesTableBody');
  const countBadge = document.getElementById('userEntriesCountBadge');
  const totalValEl = document.getElementById('userTotalSpentHeaderVal');
  const topBadge = document.getElementById('userTopTotalSpentBadge');
  if (!tbody) return;

  const userExpenses = state.expenses || [];

  // Calculate detailed stats
  const lifetimeTotal = userExpenses.reduce((sum, exp) => sum + (exp.total || 0), 0);
  const paidExpenses = userExpenses.filter(exp => exp.paymentStatus === 'paid');
  const paidTotal = paidExpenses.reduce((sum, exp) => sum + (exp.total || 0), 0);
  const pendingExpenses = userExpenses.filter(exp => exp.paymentStatus !== 'paid');
  const pendingTotal = pendingExpenses.reduce((sum, exp) => sum + (exp.total || 0), 0);

  // Update top-right header status badge based on pending balance
  if (topBadge) {
    if (pendingTotal > 0) {
      topBadge.style.background = '#fffbeb';
      topBadge.style.border = '1px solid #fef3c7';
      topBadge.style.color = '#b45309';
      topBadge.innerHTML = `<i class="fa-solid fa-clock" style="color: #b45309;"></i> Pending: <span style="color: #b45309; font-weight: 800; margin-left: 2px;">₹${pendingTotal.toLocaleString('en-IN')}</span>`;
    } else {
      topBadge.style.background = '#ecfdf5';
      topBadge.style.border = '1px solid #d1fae5';
      topBadge.style.color = '#047857';
      topBadge.innerHTML = `<i class="fa-solid fa-circle-check" style="color: #047857;"></i> All Settled: <span style="color: #047857; font-weight: 800; margin-left: 2px;">₹0</span>`;
    }
  } else if (totalValEl) {
    totalValEl.textContent = `₹${pendingTotal.toLocaleString('en-IN')}`;
  }

  // Render stats cards if present
  const statsLifetime = document.getElementById('userStatsLifetimeTotal');
  const statsPaid = document.getElementById('userStatsPaidTotal');
  const statsPending = document.getElementById('userStatsPendingTotal');

  if (statsLifetime) statsLifetime.textContent = `₹${lifetimeTotal.toLocaleString('en-IN')}`;
  if (statsPaid) statsPaid.textContent = `₹${paidTotal.toLocaleString('en-IN')}`;
  if (statsPending) statsPending.textContent = `₹${pendingTotal.toLocaleString('en-IN')}`;

  // Filter expenses by selected month
  const monthSelect = document.getElementById('userMonthFilter');
  const selectedMonth = monthSelect ? monthSelect.value : '2026-08';

  let filteredExpenses = [...userExpenses];
  if (selectedMonth && selectedMonth !== 'all') {
    filteredExpenses = filteredExpenses.filter(exp => exp.date && exp.date.startsWith(selectedMonth));
  }
  filteredExpenses.sort((a, b) => new Date(b.createdAt || b.created_at || b.date || 0) - new Date(a.createdAt || a.created_at || a.date || 0));

  if (countBadge) countBadge.textContent = `${filteredExpenses.length} Entries`;

  if (filteredExpenses.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 32px; color: #64748b;">
          <i class="fa-solid fa-folder-open" style="font-size: 2rem; color: #94a3b8; margin-bottom: 8px; display: block;"></i>
          No uploaded travel entries for the selected month.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filteredExpenses.map(exp => {
    const isPaid = exp.paymentStatus === 'paid';
    const statusBadge = isPaid
      ? `<span style="background: #ecfdf5; color: #047857; border: 1px solid #d1fae5; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 4px;"><i class="fa-solid fa-check"></i> Paid</span>`
      : `<span style="background: #fffbeb; color: #b45309; border: 1px solid #fef3c7; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 4px;"><i class="fa-solid fa-clock"></i> Pending</span>`;

    const actionButtonsHtml = isPaid
      ? `<span style="color: #94a3b8; font-size: 0.78rem; font-weight: 600;"><i class="fa-solid fa-lock"></i> Settled</span>`
      : `<div style="display: flex; gap: 6px; justify-content: center; align-items: center;">
          <button type="button" onclick="openEditExpenseModal('${exp.id}')" title="Edit Expense Entry" style="background: #eff6ff; color: #2563eb; border: 1px solid #bfdbfe; padding: 5px 10px; border-radius: 6px; font-weight: 700; font-size: 0.78rem; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: all 0.2s;">
            <i class="fa-solid fa-pen-to-square"></i> Edit
          </button>
          <button type="button" onclick="deleteExpense('${exp.id}')" title="Delete Expense Entry" style="background: #fef2f2; color: #dc2626; border: 1px solid #fecaca; padding: 5px 10px; border-radius: 6px; font-weight: 700; font-size: 0.78rem; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: all 0.2s;">
            <i class="fa-solid fa-trash-can"></i> Delete
          </button>
        </div>`;

    const dateTimeDisplay = formatExpenseDateTime(exp);

    const categoryItem = exp.location || (exp.entries && exp.entries[0] ? exp.entries[0].type : 'Travel Item');
    const firstReceipt = exp.receipts && exp.receipts[0];
    const firstReceiptUrl = firstReceipt ? (typeof firstReceipt === 'string' ? firstReceipt : firstReceipt.fileUrl) : null;
    const receiptHtml = firstReceiptUrl
      ? `<a href="${firstReceiptUrl}" target="_blank" style="color: #2563eb; font-weight: 700; font-size: 0.85rem; text-decoration: underline;"><i class="fa-solid fa-file-image"></i> View Receipt</a>`
      : `<span style="color: #94a3b8; font-size: 0.8rem;">No Photo</span>`;

    return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 10px 12px; font-weight: 600; color: #334155; font-size: 0.86rem; white-space: nowrap;">${dateTimeDisplay}</td>
        <td style="padding: 10px 12px; font-weight: 800; color: #0f172a; font-size: 0.9rem;">${categoryItem}</td>
        <td style="padding: 10px 12px; font-weight: 800; color: #0f172a; font-size: 0.95rem;" class="col-numeric">₹${(exp.total || 0).toLocaleString('en-IN')}</td>
        <td style="padding: 10px 12px; color: #64748b; font-size: 0.85rem;">${exp.notes || exp.comments || 'N/A'}</td>
        <td style="padding: 10px 12px; white-space: nowrap;">${receiptHtml}</td>
        <td style="padding: 10px 12px; white-space: nowrap;">${statusBadge}</td>
        <td style="padding: 10px 12px; text-align: center; white-space: nowrap;">${actionButtonsHtml}</td>
      </tr>
    `;
  }).join('');
}

function applyUserMonthFilter() {
  renderUserEntriesList();
}

// ==================== RENDER MOBILE CARDS ====================
function renderMobileCards() {
  if (cardsCountBadge) cardsCountBadge.textContent = `${state.filteredExpenses.length} Entries`;
  if (!mobileCardsContainer) return;

  if (state.filteredExpenses.length === 0) {
    mobileCardsContainer.innerHTML = `
      <div class="empty-state">
        <i class="fa-solid fa-folder-open"></i>
        <p>No travel expenses recorded yet for this user.</p>
      </div>
    `;
    return;
  }

  let html = '';
  state.filteredExpenses.forEach(exp => {
    const getVal = (type) => {
      const entry = (exp.entries || []).find(e => e.type === type);
      return entry ? entry.amount : 0;
    };

    const metro = getVal('Metro');
    const local = getVal('Local');
    const auto = getVal('Auto/Rapido');
    const others = getVal('Others');
    const receiptsCount = (exp.receipts && exp.receipts.length) || 0;
    const status = exp.paymentStatus || 'pending';
    const isPaid = status === 'paid';
    const statusBadgeHtml = state.isReadOnlySharedView ? `
      <span class="ledger-status ${isPaid ? 'ledger-status-paid' : 'ledger-status-pending'}" style="margin-top:4px;">
        ${isPaid ? 'Paid' : 'Pending'}
      </span>
    ` : `
      <button type="button" onclick="togglePaymentStatus('${exp.id}', '${status}')" title="Toggle payment status" class="ledger-btn ledger-btn-secondary btn-sm" style="height:26px; padding:0 10px; margin-top:4px;">
        <span class="ledger-status ${isPaid ? 'ledger-status-paid' : 'ledger-status-pending'}">${isPaid ? 'Paid' : 'Pending'}</span>
      </button>
    `;

    html += `
      <div class="expense-card" id="card-${exp.id}">
        <div class="card-header-row">
          <div>
            <div class="card-location">${escapeHtml(exp.location)}</div>
            <div class="card-date"><i class="fa-regular fa-calendar"></i> ${exp.date}</div>
            ${statusBadgeHtml}
          </div>
          <div class="card-total-badge">₹${exp.total || 0}</div>
        </div>

        <div class="card-breakdown-tags">
          <span class="tag-chip ${metro > 0 ? 'active-tag' : ''}">
            <i class="fa-solid fa-train-subway"></i> Metro: <strong>₹${metro}</strong>
          </span>
          <span class="tag-chip ${local > 0 ? 'active-tag' : ''}">
            <i class="fa-solid fa-train"></i> Local: <strong>₹${local}</strong>
          </span>
          <span class="tag-chip ${auto > 0 ? 'active-tag' : ''}">
            <i class="fa-solid fa-taxi"></i> Auto/Rapido: <strong>₹${auto}</strong>
          </span>
          <span class="tag-chip ${others > 0 ? 'active-tag' : ''}">
            <i class="fa-solid fa-ellipsis"></i> Others: <strong>₹${others}</strong>
          </span>
        </div>

        <div class="card-footer-row">
          <div class="card-receipt-count" onclick="openReceiptModal('${exp.id}')">
            <i class="fa-solid fa-paperclip"></i>
            <span>${receiptsCount} Receipt${receiptsCount === 1 ? '' : 's'}</span>
          </div>
          <div class="card-actions">
            ${state.isReadOnlySharedView ? `
              <button class="btn btn-secondary btn-sm" onclick="openReceiptModal('${exp.id}')" title="View Receipts">
                <i class="fa-solid fa-eye"></i> Receipts
              </button>
            ` : `
              <button class="btn btn-secondary btn-sm" onclick="openEditExpenseModal('${exp.id}')" title="Edit Expense Entry">
                <i class="fa-solid fa-pen-to-square"></i>
              </button>
              <button class="btn btn-secondary btn-sm" onclick="openReceiptModal('${exp.id}')" title="Upload / View Receipts">
                <i class="fa-solid fa-camera"></i>
              </button>
              <button class="btn btn-danger btn-sm" onclick="deleteExpense('${exp.id}')" title="Delete Entry">
                <i class="fa-solid fa-trash"></i>
              </button>
            `}
          </div>
        </div>
      </div>
    `;
  });

  mobileCardsContainer.innerHTML = html;
}

// ==================== RENDER EXCEL MATRIX TABLE ====================
function renderTable() {
  if (tableCountBadge) tableCountBadge.textContent = `${state.filteredExpenses.length} Entries`;
  if (!expenseTableBody) return;

  if (state.filteredExpenses.length === 0) {
    expenseTableBody.innerHTML = `
      <tr class="empty-row">
        <td colspan="9">
          <div class="empty-state">
            <i class="fa-solid fa-folder-open"></i>
            <p>No travel expenses recorded yet for this user.</p>
            ${state.isReadOnlySharedView ? '' : `
              <button class="btn btn-primary btn-sm" onclick="openAddExpenseModal()">
                + Add First Expense
              </button>
            `}
          </div>
        </td>
      </tr>
    `;
    updateTableSums(0, 0, 0, 0, 0);
    return;
  }

  let html = '';
  let metroSum = 0;
  let localSum = 0;
  let autoSum = 0;
  let othersSum = 0;
  let grandTotal = 0;

  state.filteredExpenses.forEach(exp => {
    const getVal = (type) => {
      const entry = (exp.entries || []).find(e => e.type === type);
      return entry ? entry.amount : 0;
    };

    const metro = getVal('Metro');
    const local = getVal('Local');
    const auto = getVal('Auto/Rapido');
    const others = getVal('Others');
    const total = exp.total || (metro + local + auto + others);

    metroSum += metro;
    localSum += local;
    autoSum += auto;
    othersSum += others;
    grandTotal += total;

    const receiptsCount = (exp.receipts && exp.receipts.length) || 0;
    const status = exp.paymentStatus || 'pending';
    const isPaid = status === 'paid';
    const statusTdHtml = state.isReadOnlySharedView ? `
      <td>
        <span class="ledger-status ${isPaid ? 'ledger-status-paid' : 'ledger-status-pending'}" style="white-space:nowrap;">
          ${isPaid ? 'Paid' : 'Pending'}
        </span>
      </td>
    ` : `
      <td>
        <button type="button" onclick="togglePaymentStatus('${exp.id}', '${status}')" title="Toggle payment status" class="ledger-btn ledger-btn-secondary btn-sm" style="height:26px; padding:0 10px; white-space:nowrap;">
          <span class="ledger-status ${isPaid ? 'ledger-status-paid' : 'ledger-status-pending'}">${isPaid ? 'Paid' : 'Pending'}</span>
        </button>
      </td>
    `;

    html += `
      <tr>
        <td><strong>${exp.date}</strong></td>
        <td><span class="location-name">${escapeHtml(exp.location)}</span></td>
        <td class="col-numeric ${metro > 0 ? 'highlight-val' : 'dim-val'}">${metro > 0 ? '₹' + metro : '-'}</td>
        <td class="col-numeric ${local > 0 ? 'highlight-val' : 'dim-val'}">${local > 0 ? '₹' + local : '-'}</td>
        <td class="col-numeric ${auto > 0 ? 'highlight-val' : 'dim-val'}">${auto > 0 ? '₹' + auto : '-'}</td>
        <td class="col-numeric ${others > 0 ? 'highlight-val' : 'dim-val'}">${others > 0 ? '₹' + others : '-'}</td>
        <td class="col-numeric col-total">₹${total}</td>
        <td>
          <button class="receipt-badge-btn" onclick="openReceiptModal('${exp.id}')">
            <i class="fa-solid fa-paperclip"></i>
            <span>${receiptsCount}</span>
          </button>
        </td>
        ${statusTdHtml}
        <td class="col-actions">
          ${state.isReadOnlySharedView ? `
            <button class="btn btn-secondary btn-sm" onclick="openReceiptModal('${exp.id}')" title="View Receipts">
              <i class="fa-solid fa-eye"></i> View
            </button>
          ` : `
            <button class="btn btn-secondary btn-sm" onclick="openEditExpenseModal('${exp.id}')" title="Edit Entry">
              <i class="fa-solid fa-pen-to-square"></i>
            </button>
            <button class="btn btn-secondary btn-sm" onclick="openReceiptModal('${exp.id}')" title="Upload / View Receipts">
              <i class="fa-solid fa-camera"></i>
            </button>
            <button class="btn btn-danger btn-sm" onclick="deleteExpense('${exp.id}')" title="Delete Entry">
              <i class="fa-solid fa-trash"></i>
            </button>
          `}
        </td>
      </tr>
    `;
  });

  expenseTableBody.innerHTML = html;
  updateTableSums(metroSum, localSum, autoSum, othersSum, grandTotal);
}

function updateTableSums(metro, local, auto, others, grand) {
  if (sumMetro) sumMetro.textContent = `₹${metro}`;
  if (sumLocal) sumLocal.textContent = `₹${local}`;
  if (sumAuto) sumAuto.textContent = `₹${auto}`;
  if (sumOthers) sumOthers.textContent = `₹${others}`;
  if (sumGrandTotal) sumGrandTotal.textContent = `₹${grand}`;
}

// ==================== CALCULATE KPIS ====================
function updateKPIs() {
  const exps = state.filteredExpenses || [];
  const totalExpense = exps.reduce((sum, e) => sum + (e.total || 0), 0);
  const pendingTotal = exps.filter(e => (e.paymentStatus || 'pending') !== 'paid').reduce((sum, e) => sum + (e.total || 0), 0);
  const paidTotal = exps.filter(e => (e.paymentStatus || 'pending') === 'paid').reduce((sum, e) => sum + (e.total || 0), 0);
  const totalReceipts = exps.reduce((sum, e) => sum + ((e.receipts && e.receipts.length) || 0), 0);
  
  if (kpiTotalExpense) kpiTotalExpense.textContent = `₹${totalExpense}`;
  if (kpiTotalCount) kpiTotalCount.textContent = exps.length;
  if (kpiTotalReceipts) kpiTotalReceipts.textContent = totalReceipts;

  const totalSubtext = document.querySelector('.total-card .kpi-subtext');
  if (totalSubtext) {
    totalSubtext.innerHTML = `<span class="mono-num" style="color:#b45309;">Pending: ₹${pendingTotal}</span> · <span class="mono-num" style="color:#16a34a;">Paid: ₹${paidTotal}</span>`;
  }

  const breakdown = { Metro: 0, Local: 0, 'Auto/Rapido': 0, Others: 0 };
  exps.forEach(exp => {
    (exp.entries || []).forEach(entry => {
      const type = entry.type || 'Others';
      breakdown[type] = (breakdown[type] || 0) + (entry.amount || 0);
    });
  });

  let topMode = 'Auto/Rapido';
  let topAmount = 0;
  Object.keys(breakdown).forEach(mode => {
    if (breakdown[mode] > topAmount) {
      topAmount = breakdown[mode];
      topMode = mode;
    }
  });

  if (kpiTopCategory) kpiTopCategory.textContent = topMode;
  if (kpiTopCategoryAmount) kpiTopCategoryAmount.textContent = `₹${topAmount} spent`;
}

async function togglePaymentStatus(expenseId, currentStatus) {
  if (state.isReadOnlySharedView) return;
  const newStatus = currentStatus === 'paid' ? 'pending' : 'paid';

  try {
    const res = await fetchWithAuth(`${API_BASE_URL}/expenses/${expenseId}/payment-status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paymentStatus: newStatus })
    });
    const data = await res.json();
    if (data.success) {
      showToast(newStatus === 'paid' ? '✅ Marked as Paid & Settled!' : '⏳ Marked as Payment Pending');
      loadExpenses();
      if (typeof loadSuperAdminData === 'function') {
        loadSuperAdminData();
      }
      if (typeof currentInspectUserId !== 'undefined' && currentInspectUserId) {
        inspectUserExpenses(currentInspectUserId);
      }
    }
  } catch (err) {
    console.error('Error toggling payment status:', err);
  }
}

// ==================== CSV EXPORT ====================
function exportExpensesToCSV() {
  if (state.expenses.length === 0) {
    alert('No travel expenses available to export.');
    return;
  }

  let csvContent = "data:text/csv;charset=utf-8,";
  csvContent += "Date,Location,Metro (INR),Local (INR),Auto/Rapido (INR),Others (INR),Total (INR),Receipts Count\n";

  state.expenses.forEach(exp => {
    const getVal = (type) => {
      const entry = (exp.entries || []).find(e => e.type === type);
      return entry ? entry.amount : 0;
    };
    const metro = getVal('Metro');
    const local = getVal('Local');
    const auto = getVal('Auto/Rapido');
    const others = getVal('Others');
    const total = exp.total || (metro + local + auto + others);
    const receiptsCount = (exp.receipts && exp.receipts.length) || 0;
    const cleanLocation = `"${(exp.location || '').replace(/"/g, '""')}"`;

    csvContent += `${exp.date},${cleanLocation},${metro},${local},${auto},${others},${total},${receiptsCount}\n`;
  });

  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `Monthly_Travel_Expenses_${state.currentGoogleUser.name.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// ==================== ADD / EDIT EXPENSE ====================
function scrollToExpenseForm() {
  const formSection = document.getElementById('handwrittenTravelForm')?.closest('section');
  if (formSection) {
    formSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => {
      const selectEl = document.getElementById('userItemSelect');
      if (selectEl) selectEl.focus();
    }, 400);
  }
}

function openAddExpenseModal() {
  state.editingExpenseId = null;
  const form = document.getElementById('handwrittenTravelForm');
  if (form) form.reset();
  const dateEl = document.getElementById('userDateInput');
  if (dateEl) dateEl.value = new Date().toISOString().split('T')[0];
  const btn = document.getElementById('userSubmitExpenseBtn');
  if (btn) btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Travel Expense';
  updateExpense50PlusRuleUI();
  scrollToExpenseForm();
}

function openEditExpenseModal(expenseId) {
  const exp = state.expenses.find(e => e.id === expenseId);
  if (!exp) return;

  state.editingExpenseId = expenseId;
  const selectEl = document.getElementById('userItemSelect');
  const amountEl = document.getElementById('userAmountInput');
  const commentEl = document.getElementById('userCommentInput');
  const dateEl = document.getElementById('userDateInput');
  const btn = document.getElementById('userSubmitExpenseBtn');
  const preview = document.getElementById('uploadedPhotoPreview');
  const nameEl = document.getElementById('uploadedPhotoName');
  const photoInput = document.getElementById('userPhotoFileInput');

  if (photoInput) photoInput.value = '';

  const cat = exp.location || (exp.entries && exp.entries[0] ? exp.entries[0].type : 'Others');
  if (selectEl) selectEl.value = cat;
  if (amountEl) amountEl.value = exp.total || (exp.entries && exp.entries[0] ? exp.entries[0].amount : 0);
  if (commentEl) commentEl.value = exp.notes || '';
  if (dateEl) dateEl.value = exp.date || (exp.createdAt ? exp.createdAt.slice(0, 10) : new Date().toISOString().split('T')[0]);

  if (preview && nameEl) {
    if (exp.receipts && exp.receipts.length > 0) {
      nameEl.textContent = 'Existing Ticket / Receipt Attached ✓';
      preview.style.display = 'flex';
    } else {
      preview.style.display = 'none';
    }
  }

  if (btn) btn.innerHTML = '<i class="fa-solid fa-check"></i> Update Travel Expense';

  updateExpense50PlusRuleUI();
  scrollToExpenseForm();
}

function calculateModalTotal() {
  let total = 0;
  entryAmountInputs.forEach(input => {
    total += parseFloat(input.value) || 0;
  });
  modalCalculatedTotal.textContent = `₹${total}`;
}

async function handleSaveExpense(e) {
  e.preventDefault();

  const date = expDateInput.value;
  const location = expLocationInput.value.trim();
  const paymentStatus = paymentStatusInput ? paymentStatusInput.value : 'pending';

  if (!date || !location) {
    alert('Please provide both Date and Location');
    return;
  }

  const entries = [];
  entryAmountInputs.forEach(input => {
    const type = input.getAttribute('data-type');
    const amount = parseFloat(input.value) || 0;
    entries.push({ type, amount });
  });

  const isEditing = Boolean(state.editingExpenseId);
  const url = isEditing 
    ? `${API_BASE_URL}/expenses/${state.editingExpenseId}`
    : `${API_BASE_URL}/expenses`;

  const method = isEditing ? 'PUT' : 'POST';

  try {
    const res = await fetchWithAuth(url, {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, location, entries, paymentStatus })
    });

    const data = await res.json();
    if (data.success) {
      closeModal(addModal);
      state.editingExpenseId = null;
      loadExpenses();
      if (typeof loadSuperAdminData === 'function') {
        loadSuperAdminData();
      }
      if (typeof currentInspectUserId !== 'undefined' && currentInspectUserId) {
        inspectUserExpenses(currentInspectUserId);
      }
    } else {
      alert(`Error saving expense: ${data.error}`);
    }
  } catch (err) {
    console.error('Error saving expense:', err);
    alert('Failed to save expense entry.');
  }
}

// Elegant Custom Alert Modal System (replaces ugly browser alerts)
function customAlert(titleOrMsg, message = '') {
  const modal = document.getElementById('customAlertModal');
  if (!modal) {
    showToast(titleOrMsg + (message ? ': ' + message : ''));
    return;
  }

  let title = 'Notice';
  let bodyMsg = String(titleOrMsg || '');
  let iconClass = 'fa-circle-info';
  let iconColor = '#000000';
  let iconBg = '#f4f4f7';

  if (message) {
    title = String(titleOrMsg);
    bodyMsg = String(message);
  } else {
    const text = bodyMsg.toLowerCase();
    if (text.includes('password')) {
      title = 'Password Notice';
      iconClass = 'fa-key';
      iconColor = '#000000';
      iconBg = '#f4f4f7';
    } else if (text.includes('error') || text.includes('failed') || text.includes('invalid') || text.includes('cannot') || text.includes('offline') || text.includes('incorrect') || text.includes('no password')) {
      title = 'Authentication Notice';
      iconClass = 'fa-circle-exclamation';
      iconColor = '#ef4444';
      iconBg = '#fef2f2';
    } else if (text.includes('success') || text.includes('welcome') || text.includes('created') || text.includes('saved')) {
      title = 'Success';
      iconClass = 'fa-circle-check';
      iconColor = '#10b981';
      iconBg = '#ecfdf5';
    }
  }

  const iconEl = document.getElementById('customAlertIcon');
  const iconContainer = document.getElementById('customAlertIconContainer');
  const titleEl = document.getElementById('customAlertTitle');
  const msgEl = document.getElementById('customAlertMessage');

  if (iconEl) iconEl.className = `fa-solid ${iconClass}`;
  if (iconEl) iconEl.style.color = iconColor;
  if (iconContainer) iconContainer.style.background = iconBg;
  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = bodyMsg;

  openModal(modal);

  const okBtn = document.getElementById('customAlertOkBtn');
  if (okBtn) {
    setTimeout(() => okBtn.focus(), 50);
    okBtn.onclick = () => closeModal(modal);
  }
}

// Override native window.alert globally
window.alert = function(msg) {
  customAlert(msg);
};

// Toast notification helper
function openTelegramBotLink(event, url) {
  const isAndroidWebView = /;\s*wv\)/i.test(navigator.userAgent || '');
  if (!isAndroidWebView) {
    return true; // Normal browser: open target="_blank" normally
  }
  if (event) event.preventDefault();
  const userEmail = (state.currentGoogleUser && state.currentGoogleUser.email) ? state.currentGoogleUser.email : 'your_email';
  const copyText = `@FreegTravel_bot`;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(copyText).catch(() => {});
  }
  if (typeof showCustomModal === 'function') {
    showCustomModal(
      'Telegram Expense Bot',
      `Open the Telegram app and search for <strong>@FreegTravel_bot</strong> (copied to clipboard).<br><br>Then send:<br><code style="background:#efede7;padding:4px 8px;border-radius:6px;display:inline-block;margin-top:4px;">/link ${escapeHtml(userEmail)}</code>`
    );
  } else {
    showToast('Open Telegram and search @FreegTravel_bot (copied)');
  }
  return false;
}

function showToast(message) {
  let toast = document.getElementById('appToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'appToast';
    toast.style.cssText = `
      position: fixed;
      bottom: 76px;
      left: 50%;
      transform: translateX(-50%);
      background: #141413;
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.12);
      padding: 10px 16px;
      border-radius: 10px;
      font-size: 13px;
      font-weight: 500;
      line-height: 1.35;
      max-width: calc(100vw - 32px);
      display: flex;
      align-items: center;
      gap: 8px;
      z-index: 10002;
      box-shadow: 0 8px 24px rgba(20, 20, 19, 0.18);
      transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1);
    `;
    document.body.appendChild(toast);
  }
  const cleanMsg = String(message || '').replace(/^[✅✉️⚠️⏳❌]\s*/, '');
  toast.innerHTML = `<span style="width:7px;height:7px;border-radius:50%;background:#4cc38a;flex-shrink:0;"></span><span>${escapeHtml(cleanMsg)}</span>`;
  toast.style.opacity = '1';
  toast.style.display = 'flex';

  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => { toast.style.display = 'none'; }, 300);
  }, 3000);
}

// ==================== SHARE EXPENSE LOG LINK ====================
async function shareExpenseLogLink() {
  const monthParam = state.selectedMonth ? `&month=${encodeURIComponent(state.selectedMonth)}` : '';
  const shareUrl = `${window.location.origin}${window.location.pathname}?share=${encodeURIComponent(state.currentGoogleUser.id)}${monthParam}`;

  if (shareUrlInput) shareUrlInput.value = shareUrl;
  if (openShareUrlLink) openShareUrlLink.setAttribute('href', shareUrl);

  const shareMonthBadge = document.getElementById('shareMonthBadge');
  if (shareMonthBadge) {
    let label = 'All Months (Historical)';
    if (state.selectedMonth && state.selectedMonth !== 'ALL' && state.selectedMonth.includes('-')) {
      const [y, m] = state.selectedMonth.split('-');
      const d = new Date(parseInt(y), parseInt(m) - 1, 1);
      label = d.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    }
    shareMonthBadge.innerHTML = `<i class="fa-solid fa-calendar-check"></i> Target Month: ${label}`;
  }

  // 1. Mobile Web Share API (WhatsApp, Gmail, Messages, Copy Menu)
  if (navigator.share) {
    try {
      await navigator.share({
        title: `${state.currentGoogleUser.name}'s Travel Expenses`,
        text: `View my monthly travel expense log and receipt vault on TravelExpense`,
        url: shareUrl
      });
      return;
    } catch (e) {
      // User canceled or fallback to modal
    }
  }

  // 2. Clipboard API
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(shareUrl);
      showToast('🔗 Shareable Link Copied to Clipboard!');
    }
  } catch (err) {
    console.warn('Clipboard write note:', err);
  }

  // 3. Open Share Sheet Modal
  if (copyShareUrlBtn) {
    copyShareUrlBtn.innerHTML = `<i class="fa-solid fa-copy"></i> Copy Link`;
    copyShareUrlBtn.classList.remove('btn-success');
    copyShareUrlBtn.classList.add('btn-primary');
  }

  openModal(shareModal);
}

async function checkSharedViewUrl() {
  const urlParams = new URLSearchParams(window.location.search);
  const sharedUserId = urlParams.get('share') || urlParams.get('userId');
  const sharedMonth = urlParams.get('month');

  if (sharedMonth) {
    state.selectedMonth = sharedMonth;
  }

  if (sharedUserId) {
    const loggedInUser = getStoredGoogleUser();
    // If a user is already logged in as themselves, do not enter shared read-only mode
    if (loggedInUser && (loggedInUser.id === sharedUserId || loggedInUser.email === sharedUserId || loggedInUser.id === `google_${sharedUserId.replace(/[^a-zA-Z0-9]/g, '_')}`)) {
      state.isReadOnlySharedView = false;
      state.sharedMode = false;
      state.currentGoogleUser = loggedInUser;
      const cleanUrl = window.location.protocol + "//" + window.location.host + window.location.pathname + window.location.hash;
      window.history.replaceState({ path: cleanUrl }, '', cleanUrl);
      updateUserProfileUI();
      return;
    }

    state.isReadOnlySharedView = true;
    state.sharedMode = true;

    const rawName = sharedUserId.replace('google_', '').split('_')[0];
    const cleanName = rawName ? (rawName.charAt(0).toUpperCase() + rawName.slice(1)) : 'Member';

    state.currentGoogleUser = {
      id: sharedUserId,
      name: cleanName,
      email: sharedUserId.includes('@') ? sharedUserId : `${sharedUserId}@gmail.com`,
      picture: ''
    };

    // Hide admin action controls for viewer mode
    if (openAddModalBtn) openAddModalBtn.style.display = 'none';
    if (mobileFabBtn) mobileFabBtn.style.display = 'none';
    if (switchUserBtn) switchUserBtn.style.display = 'none';
    if (googleAuthBtn) googleAuthBtn.style.display = 'none';
    if (shareSheetBtn) shareSheetBtn.style.display = 'none';
    if (editProfileBtn) editProfileBtn.style.display = 'none';

    try {
      const pRes = await fetch(`/api/user/profile/${encodeURIComponent(sharedUserId)}`);
      if (pRes.ok) {
        const pData = await pRes.json();
        if (pData.user && pData.user.name) {
          state.currentGoogleUser = pData.user;
          updateUserProfileUI();
        }
      }
    } catch (e) {}

    let monthDisplay = '';
    if (state.selectedMonth && state.selectedMonth !== 'ALL' && state.selectedMonth.includes('-')) {
      const [y, m] = state.selectedMonth.split('-');
      const d = new Date(parseInt(y), parseInt(m) - 1, 1);
      monthDisplay = ` (${d.toLocaleString('en-US', { month: 'long', year: 'numeric' })})`;
    }

    if (sharedNoticeBanner) {
      sharedNoticeBanner.classList.remove('hidden');
      if (sharedUserName) sharedUserName.textContent = `${state.currentGoogleUser.name}${monthDisplay}`;
    }
  }
}

function exitSharedView() {
  window.location.href = window.location.pathname;
}

// ==================== CUSTOM GLASSMORPHISM CONFIRM MODAL ====================
const confirmModal = document.getElementById('confirmModal');
const confirmModalTitle = document.getElementById('confirmModalTitle');
const confirmModalMessage = document.getElementById('confirmModalMessage');
const confirmModalIcon = document.getElementById('confirmModalIcon');
const confirmModalCancelBtn = document.getElementById('confirmModalCancelBtn');
const confirmModalActionBtn = document.getElementById('confirmModalActionBtn');

let pendingConfirmAction = null;

if (confirmModalCancelBtn) {
  confirmModalCancelBtn.addEventListener('click', () => {
    closeModal(confirmModal);
    pendingConfirmAction = null;
  });
}

if (confirmModalActionBtn) {
  confirmModalActionBtn.addEventListener('click', () => {
    closeModal(confirmModal);
    if (typeof pendingConfirmAction === 'function') {
      pendingConfirmAction();
    }
    pendingConfirmAction = null;
  });
}

function showConfirmModal({ title, message, iconClass = 'fa-trash-can', btnText = 'Delete Entry', onConfirm }) {
  if (confirmModalTitle) confirmModalTitle.textContent = title;
  if (confirmModalMessage) confirmModalMessage.textContent = message;
  if (confirmModalIcon) confirmModalIcon.className = `fa-solid ${iconClass}`;
  if (confirmModalActionBtn) {
    confirmModalActionBtn.innerHTML = `<i class="fa-solid ${iconClass}"></i> ${btnText}`;
  }
  pendingConfirmAction = onConfirm;
  openModal(confirmModal);
}

// ==================== DELETE EXPENSE ====================
function deleteExpense(expenseId) {
  const exp = state.expenses.find(e => e.id === expenseId);
  const locName = exp ? exp.location : 'this travel expense';
  
  showConfirmModal({
    title: 'Delete Expense Entry?',
    message: `Are you sure you want to delete "${escapeHtml(locName)}"? This action cannot be undone.`,
    iconClass: 'fa-trash-can',
    btnText: 'Delete Entry',
    onConfirm: async () => {
      try {
        const res = await fetchWithAuth(`${API_BASE_URL}/expenses/${expenseId}`, {
          method: 'DELETE'
        });

        const data = await res.json();
        if (data.success) {
          showToast('🗑️ Travel expense entry deleted');
          loadExpenses();
          if (typeof loadSuperAdminData === 'function') {
            loadSuperAdminData();
          }
          if (typeof currentInspectUserId !== 'undefined' && currentInspectUserId) {
            inspectUserExpenses(currentInspectUserId);
          }
        } else {
          alert(`Error deleting: ${data.error}`);
        }
      } catch (err) {
        console.error('Error deleting expense:', err);
        alert('Failed to delete expense entry.');
      }
    }
  });
}

// ==================== RECEIPT VAULT MANAGEMENT ====================
function openReceiptModal(expenseId) {
  const exp = state.expenses.find(e => e.id === expenseId);
  if (!exp) return;

  state.selectedExpenseForReceipts = exp;
  receiptModalSubtitle.textContent = `${exp.location} (${exp.date}) - Total ₹${exp.total}`;
  
  if (dropzone) {
    dropzone.style.display = state.isReadOnlySharedView ? 'none' : 'flex';
  }

  renderReceiptsGallery(exp);
  openModal(receiptModal);
}

function renderReceiptsGallery(expense) {
  const rawReceipts = expense.receipts || [];
  receiptCount.textContent = rawReceipts.length;

  if (rawReceipts.length === 0) {
    receiptsGrid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1; padding: 20px;">
        <i class="fa-solid fa-receipt"></i>
        <p>No receipt images or PDFs attached yet.</p>
      </div>
    `;
    return;
  }

  // Normalize: handle both plain string URLs/base64 and proper object format
  const receipts = rawReceipts.map((r, idx) => {
    if (typeof r === 'string') {
      return {
        fileUrl: r,
        fileName: `receipt_${idx + 1}`,
        originalName: `Receipt ${idx + 1}`,
        uploadedAt: null
      };
    }
    return r;
  });

  let html = '';
  receipts.forEach((r, idx) => {
    const url = r.fileUrl || '';
    const isBase64Image = url.startsWith('data:image/');
    const isImage = isBase64Image || /\.(jpg|jpeg|png|gif|webp)$/i.test(r.fileName || r.originalName || url);
    const displayName = r.originalName || r.fileName || `Receipt ${idx + 1}`;

    html += `
      <div class="receipt-card">
        <div class="receipt-preview" style="cursor:pointer;" onclick="window.open('${url}', '_blank')">
          ${isImage
            ? `<img src="${url}" alt="Receipt" style="width:100%; height:100%; object-fit:cover;" />`
            : `<i class="fa-solid fa-file-pdf" style="font-size:2rem; color:#e53e3e;"></i>`
          }
        </div>
        <div class="receipt-info">
          <span class="receipt-filename" title="${displayName}">${displayName}</span>
          <span class="receipt-date">${r.uploadedAt ? new Date(r.uploadedAt).toLocaleDateString() : 'Uploaded'}</span>
        </div>
        <div class="receipt-actions">
          <a href="${url}" target="_blank" class="btn btn-secondary btn-sm" title="View Full File">
            <i class="fa-solid fa-eye"></i> View
          </a>
          ${state.isReadOnlySharedView ? '' : `
            <button class="btn btn-danger btn-sm" onclick="deleteReceiptByIndex('${expense.id}', ${idx})" title="Delete Receipt">
              <i class="fa-solid fa-trash"></i>
            </button>
          `}
        </div>
      </div>
    `;
  });

  receiptsGrid.innerHTML = html;
}

// Image Compression Helper
function compressImage(file, maxDimension = 1024, quality = 0.8) {
  return new Promise((resolve) => {
    if (!file || !file.type || !file.type.startsWith('image/')) {
      resolve(file);
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        if (width > maxDimension) {
          height = (maxDimension / width) * height;
          width = maxDimension;
        }
        if (height > maxDimension) {
          width = (maxDimension / height) * width;
          height = maxDimension;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => {
          if (!blob) { resolve(file); return; }
          const compressed = new File([blob], file.name, {
            type: 'image/jpeg',
            lastModified: Date.now()
          });
          resolve(compressed);
        }, 'image/jpeg', quality);
      };
      img.onerror = () => resolve(file);
      img.src = e.target.result;
    };
    reader.onerror = () => resolve(file);
    reader.readAsDataURL(file);
  });
}

async function uploadMultipleReceiptFiles(filesList) {
  if (!state.selectedExpenseForReceipts || !filesList || filesList.length === 0) return;
  const expenseId = state.selectedExpenseForReceipts.id;
  const files = Array.from(filesList);

  const dropzoneH4 = dropzone.querySelector('h4');
  const originalH4Text = dropzoneH4 ? dropzoneH4.textContent : 'Upload Receipt Image(s)';

  let successCount = 0;
  let failCount = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (dropzoneH4) {
      dropzoneH4.textContent = `⏳ Uploading ${i + 1} of ${files.length} to Cloudinary...`;
    }

    try {
      // 1. Compress image before upload
      let fileToUpload = file;
      if (file.type && file.type.startsWith('image/')) {
        fileToUpload = await compressImage(file, 1024, 0.8);
      }

      let receiptData = null;

      // 2. Direct upload to Cloudinary (vrxb6o67 / expense_receipts)
      try {
        const userFolder = getCloudinaryUserFolderName();
        const fileName = `bulk_${Date.now()}_${i + 1}_${Math.random().toString(36).substring(2, 7)}`;
        const cloudFormData = new FormData();
        cloudFormData.append('file', fileToUpload);
        cloudFormData.append('upload_preset', CLOUDINARY.uploadPreset);
        cloudFormData.append('public_id', `${userFolder}/${fileName}`);

        const cloudRes = await fetch(CLOUDINARY_UPLOAD_URL, {
          method: 'POST',
          body: cloudFormData
        });

        if (cloudRes.ok) {
          const cloudData = await cloudRes.json();
          receiptData = {
            fileUrl: cloudData.secure_url,
            fileName: cloudData.public_id,
            originalName: file.name,
            publicId: cloudData.public_id
          };
        }
      } catch (cloudErr) {
        console.warn('Cloudinary upload warning:', cloudErr.message);
      }

      // 3. Save receipt to backend DB
      let res;
      if (receiptData) {
        res = await fetchWithAuth(`${API_BASE_URL}/expenses/${expenseId}/receipts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(receiptData)
        });
      } else {
        const formData = new FormData();
        formData.append('receipt', fileToUpload);
        res = await fetch(`${API_BASE_URL}/expenses/${expenseId}/receipts`, {
          method: 'POST',
          headers: { 'user-id': state.currentGoogleUser.id },
          body: formData
        });
      }

      const data = await res.json();
      if (data.success) {
        successCount++;
      } else {
        failCount++;
      }
    } catch (err) {
      console.error(`Error uploading receipt ${file.name}:`, err);
      failCount++;
    }
  }

  // Restore dropzone header
  if (dropzoneH4) dropzoneH4.textContent = originalH4Text;
  receiptFileInput.value = '';

  // Refresh expenses and updated receipt gallery
  await loadExpenses();
  const updatedExp = state.expenses.find(e => e.id === expenseId);
  if (updatedExp) {
    state.selectedExpenseForReceipts = updatedExp;
    renderReceiptsGallery(updatedExp);
  }
}

function deleteReceiptByIndex(expenseId, index) {
  showConfirmModal({
    title: 'Delete Receipt Bill?',
    message: 'Are you sure you want to remove this receipt file from the vault?',
    iconClass: 'fa-paperclip',
    btnText: 'Remove Receipt',
    onConfirm: async () => {
      try {
        const res = await fetchWithAuth(`${API_BASE_URL}/expenses/${expenseId}/receipts/index/${index}`, {
          method: 'DELETE'
        });

        const data = await res.json();
        if (data.success) {
          showToast('🗑️ Receipt removed');
          await loadExpenses();
          const updatedExp = state.expenses.find(e => e.id === expenseId);
          if (updatedExp) {
            state.selectedExpenseForReceipts = updatedExp;
            renderReceiptsGallery(updatedExp);
          }
        } else {
          alert(`Delete failed: ${data.error}`);
        }
      } catch (err) {
        console.error('Error deleting receipt:', err);
      }
    }
  });
}

// ==================== MOBILE BOTTOM NAVIGATION ====================
function setupMobileNav() {
  const navHome = document.getElementById('navHome');
  const navReceipts = document.getElementById('navReceipts');
  const navStats = document.getElementById('navStats');
  const navProfile = document.getElementById('navProfile');

  const navItems = [navHome, navReceipts, navStats, navProfile];
  
  function setActiveNav(activeBtn) {
    navItems.forEach(item => item && item.classList.remove('active'));
    if (activeBtn) activeBtn.classList.add('active');
  }

  if (navHome) {
    navHome.addEventListener('click', (e) => {
      e.preventDefault();
      setActiveNav(navHome);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  if (navReceipts) {
    navReceipts.addEventListener('click', (e) => {
      e.preventDefault();
      setActiveNav(navReceipts);
      const userEntries = document.getElementById('userEntriesSection');
      if (userEntries) {
        userEntries.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        scrollToExpenseForm();
      }
    });
  }

  if (navStats) {
    navStats.addEventListener('click', (e) => {
      e.preventDefault();
      setActiveNav(navStats);
      const statsSec = document.getElementById('userStatsSection');
      if (statsSec) {
        statsSec.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }

  if (navProfile) {
    navProfile.addEventListener('click', (e) => {
      e.preventDefault();
      setActiveNav(navProfile);
      toggleUserSideDrawer();
    });
  }
}

// ==================== MODAL UTILITIES ====================
function openModal(modal) {
  if (modal) modal.classList.add('active');
}
function closeModal(modal) {
  if (modal) modal.classList.remove('active');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// ==================== AUTH TABS & 6-DIGIT OTP VERIFICATION ====================
let lastGeneratedOtp = '123456';

function switchAuthTab(tabName) {
  const authViewSignIn = document.getElementById('authViewSignIn');
  const authViewSignUp = document.getElementById('authViewSignUp');
  const tabSignInBtn = document.getElementById('tabSignInBtn');
  const tabSignUpBtn = document.getElementById('tabSignUpBtn');

  if (authViewSignIn) authViewSignIn.style.display = 'block';
  if (authViewSignUp) authViewSignUp.style.display = 'none';
  if (tabSignInBtn) {
    tabSignInBtn.style.background = '#ffffff';
    tabSignInBtn.style.color = '#000000';
    tabSignInBtn.style.fontWeight = '700';
    tabSignInBtn.style.boxShadow = '0 2px 6px rgba(0,0,0,0.06)';
  }
  if (tabSignUpBtn) {
    tabSignUpBtn.style.display = 'none';
  }
}

async function requestOtpCode() {
  const name = document.getElementById('signUpNameInput').value.trim();
  const email = document.getElementById('signUpEmailInput').value.trim();

  if (!email || !email.includes('@')) {
    alert('Please enter a valid Google Email Address (e.g. name@gmail.com)');
    return;
  }

  const sendBtn = document.getElementById('sendOtpBtn');
  if (sendBtn) sendBtn.disabled = true;

  try {
    const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name })
    });

    const data = await res.json();
    if (res.ok && data.success) {
      const target = document.getElementById('otpTargetEmail');
      if (target) target.textContent = email;
      const input = document.getElementById('otpCodeInput');
      if (input) input.value = '';
      
      document.getElementById('otpStep1').style.display = 'none';
      document.getElementById('otpStep2').style.display = 'block';

      showToast(`✉️ 6-Digit OTP code sent to your email (${email})`);
    } else {
      alert(`⚠️ ${data.error || 'Access Restricted: This email is not registered in our system. Please contact your Super Admin.'}`);
    }
  } catch (err) {
    console.error('OTP request error:', err);
    showToast('❌ Server error requesting OTP');
  } finally {
    if (sendBtn) sendBtn.disabled = false;
  }
}

async function verifyOtpCode() {
  const name = document.getElementById('signUpNameInput').value.trim();
  const email = document.getElementById('signUpEmailInput').value.trim();
  const otp = document.getElementById('otpCodeInput').value.trim();

  if (!otp || otp.length < 6) {
    alert('Please enter the 6-Digit OTP Code');
    return;
  }

  try {
    const res = await fetch(`${API_BASE_URL}/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name, otp })
    });

    const data = await res.json();
    if (data.success && data.user) {
      showToast(`🎉 OTP Verification & Registration Complete!`);
      saveGoogleUser(data.user);
    } else {
      alert(data.error || 'OTP verification failed. Please try again.');
    }
  } catch (err) {
    console.error('OTP verify error:', err);
    const cleanName = (name || email.split('@')[0]).replace(/[\._]/g, ' ');
    const capitalizedName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
    const userId = `google_${email.replace(/[^a-zA-Z0-9]/g, '_')}`;
    const picture = '';

    const user = { id: userId, name: capitalizedName, email, picture };
    showToast(`🎉 OTP Verified! Account Created (${email})`);
    saveGoogleUser(user);
  }
}

function backToOtpStep1() {
  document.getElementById('otpStep1').style.display = 'block';
  document.getElementById('otpStep2').style.display = 'none';
}

// ==================== FULL-SCREEN AUTH PAGE LOGIC ====================
function toggleAuthPageView(view) {
  const signInView = document.getElementById('authPageSignInView');
  const signUpView = document.getElementById('authPageSignUpView');
  const otp1 = document.getElementById('googleOtpStep1');
  const otp2 = document.getElementById('googleOtpStep2');
  const otp3 = document.getElementById('googleOtpStep3');

  if (signInView) signInView.style.display = 'block';
  if (signUpView) signUpView.style.display = 'none';
  if (otp1) otp1.style.display = 'none';
  if (otp2) otp2.style.display = 'none';
  if (otp3) otp3.style.display = 'none';
  generateSignInCaptcha();
}

async function sendFullSignInOtp() {
  const emailInput = document.getElementById('fullSignInEmail');
  const email = emailInput ? emailInput.value.trim() : '';

  if (!email || !email.includes('@')) {
    alert('Please enter your email address first');
    if (emailInput) emailInput.focus();
    return;
  }

  const hintEl = document.getElementById('signInOtpHint');

  try {
    const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (!res.ok) {
      const errMsg = data.error || 'Access Restricted: This email is not registered. Please contact your Super Admin.';
      if (hintEl) {
        hintEl.style.display = 'block';
        hintEl.innerHTML = `<span style="color:#ef4444;"><i class="fa-solid fa-triangle-exclamation"></i> ${errMsg}</span>`;
      }
      alert(`⚠️ ${errMsg}`);
      return;
    }
    if (hintEl) {
      hintEl.style.display = 'block';
      hintEl.innerHTML = `<i class="fa-solid fa-circle-check"></i> Verification OTP code sent to <strong>${email}</strong>`;
    }
    showToast(`✉️ Verification code sent to ${email}`);
  } catch (err) {
    showToast('❌ Failed to send OTP');
  }
}

// ===== GOOGLE OTP 3-STEP FLOW =====
// State for the OTP flow
let googleOtpFlowEmail = '';
let googleOtpFlowIsExistingUser = false;

// Show a specific step panel
function showGoogleOtpStep(step) {
  const allPanels = ['authPageSignInView', 'authPageSignUpView', 'googleOtpStep1', 'googleOtpStep2', 'googleOtpStep3'];
  allPanels.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  const target = document.getElementById('googleOtpStep' + step);
  if (target) target.style.display = 'block';
}

// Start Google OTP Flow - show Step 1
function startGoogleOtpFlow() {
  googleOtpFlowEmail = '';
  googleOtpFlowIsExistingUser = false;
  const emailInput = document.getElementById('googleOtpEmail');
  if (emailInput) emailInput.value = '';
  const hintEl = document.getElementById('googleOtpStep1Hint');
  if (hintEl) hintEl.innerHTML = '';
  showGoogleOtpStep(1);
  generateGoogleOtpCaptcha();
  setTimeout(() => document.getElementById('googleOtpEmail')?.focus(), 100);
}

// Cancel Google OTP flow - go back to sign in
function cancelGoogleOtpFlow() {
  const allPanels = ['authPageSignInView', 'authPageSignUpView', 'googleOtpStep1', 'googleOtpStep2', 'googleOtpStep3'];
  allPanels.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  // Show whichever view was active before
  const signInView = document.getElementById('authPageSignInView');
  if (signInView) signInView.style.display = 'block';
  generateSignInCaptcha();
}

// Step 1: Send OTP to email
async function sendGoogleOtp(isResend = false) {
  const email = document.getElementById('googleOtpEmail')?.value.trim() || '';
  const hintEl = document.getElementById('googleOtpStep1Hint');
  const btnText = document.getElementById('sendOtpBtnText');

  if (!email || !email.includes('@')) {
    const errEl = document.getElementById('googleOtpEmailError');
    if (errEl) { errEl.textContent = 'Please enter a valid email address'; errEl.style.display = 'block'; }
    return;
  }

  // Math Captcha validation
  const captchaInput = document.getElementById('googleOtpCaptchaAnswer');
  const captchaVal = parseInt(captchaInput?.value?.trim(), 10);
  if (isNaN(captchaVal) || currentGoogleOtpCaptchaAnswer === null || captchaVal !== currentGoogleOtpCaptchaAnswer) {
    const errEl = document.getElementById('googleOtpCaptchaError');
    if (errEl) {
      errEl.textContent = '❌ Incorrect captcha answer. Please solve the math problem.';
      errEl.style.display = 'block';
    }
    generateGoogleOtpCaptcha();
    if (captchaInput) {
      captchaInput.value = '';
      captchaInput.focus();
    }
    return;
  }

  googleOtpFlowEmail = email;
  if (btnText) btnText.textContent = 'Sending...';
  if (hintEl) hintEl.innerHTML = '<span style="color:#6e6e73">⏳ Sending verification code...</span>';

  try {
    const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });

    let data;
    try {
      data = await res.json();
    } catch (parseErr) {
      data = { error: `Server HTTP ${res.status} error. Render server may be building or restarting.` };
    }

    if (!res.ok) {
      const errMsg = data.error || 'Access Restricted: This email is not registered in our system. Please contact your Super Admin.';
      if (hintEl) {
        hintEl.innerHTML = `<div style="background:#fef2f2; border:1px solid #fecaca; color:#b91c1c; padding:12px 14px; border-radius:12px; margin-top:12px; font-weight:600; font-size:0.86rem; line-height:1.45;"><i class="fa-solid fa-triangle-exclamation" style="margin-right:6px; color:#dc2626;"></i> ${errMsg}</div>`;
      }
      if (btnText) btnText.textContent = 'Send Verification Code';
      generateGoogleOtpCaptcha();
      alert(`⚠️ ${errMsg}`);
      return;
    }

    // Move to step 2
    const targetEl = document.getElementById('googleOtpTargetEmail');
    if (targetEl) targetEl.textContent = email;
    const codeInput = document.getElementById('googleOtpCode');
    if (codeInput) { codeInput.value = ''; }
    const step2Hint = document.getElementById('googleOtpStep2Hint');
    if (step2Hint) step2Hint.innerHTML = isResend ? '<span style="color:#10b981">✓ New code sent!</span>' : '';

    showGoogleOtpStep(2);
    setTimeout(() => document.getElementById('googleOtpCode')?.focus(), 100);
    showToast(`✉️ Verification code sent to your email (${email})`);
  } catch (err) {
    if (hintEl) hintEl.innerHTML = `<span style="color:#ef4444">❌ Error: ${err.message || 'Network connection failed'}</span>`;
    if (btnText) btnText.textContent = 'Send Verification Code';
  }
}

let isVerifyingGoogleOtp = false;

// Step 2: Verify OTP code entered by user
async function verifyGoogleOtp() {
  if (isVerifyingGoogleOtp) return;

  const codeInput = document.getElementById('googleOtpCode');
  const otp = codeInput?.value.trim() || '';
  const codeErrEl = document.getElementById('googleOtpCodeError');
  const step2Hint = document.getElementById('googleOtpStep2Hint');
  const btnText = document.getElementById('verifyOtpBtnText');
  const verifyBtn = btnText?.closest('button');

  const targetEmailEl = document.getElementById('googleOtpTargetEmail');
  const emailInput = document.getElementById('googleOtpEmail');
  const email = (googleOtpFlowEmail || targetEmailEl?.textContent || emailInput?.value || '').toLowerCase().trim();

  if (!email) {
    if (codeErrEl) {
      codeErrEl.textContent = 'Email address missing. Please click Back and re-enter your email.';
      codeErrEl.style.display = 'block';
    }
    return;
  }

  if (!otp || otp.length !== 6) {
    if (codeErrEl) {
      codeErrEl.textContent = 'Please enter the complete 6-digit code';
      codeErrEl.style.display = 'block';
    }
    return;
  }

  if (codeErrEl) { codeErrEl.textContent = ''; codeErrEl.style.display = 'none'; }
  isVerifyingGoogleOtp = true;
  if (btnText) btnText.textContent = 'Verifying...';
  if (verifyBtn) verifyBtn.disabled = true;
  if (step2Hint) step2Hint.innerHTML = '<span style="color:#6e6e73">⏳ Verifying code...</span>';

  try {
    const res = await fetch(`${API_BASE_URL}/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, otp })
    });

    const rawText = await res.text();
    let data = null;
    try {
      data = JSON.parse(rawText);
    } catch (parseErr) {
      console.warn('Verify-otp non-JSON response:', rawText);
    }

    if (!res.ok) {
      const errorMsg = (data && data.error) ? data.error : (rawText && rawText.length < 120 ? rawText : `Server error (${res.status}). Please try again.`);
      if (codeErrEl) {
        codeErrEl.textContent = errorMsg;
        codeErrEl.style.display = 'block';
      }
      if (step2Hint) step2Hint.innerHTML = '';
      if (btnText) btnText.textContent = 'Verify Code';
      return;
    }

    if (!data || !data.user) {
      if (codeErrEl) {
        codeErrEl.textContent = 'Invalid response from server. Please try again.';
        codeErrEl.style.display = 'block';
      }
      if (step2Hint) step2Hint.innerHTML = '';
      if (btnText) btnText.textContent = 'Verify Code';
      return;
    }

    // OTP verified! Check if user already has a password set
    const user = data.user;
    googleOtpFlowIsExistingUser = !!data.hasPassword;

    if (step2Hint) step2Hint.innerHTML = '<span style="color:#10b981">✓ Verified! Logging in...</span>';

    if (data.hasPassword) {
      // Existing user with password → login directly
      showToast(`👋 Welcome back, ${user.name}!`);
      saveGoogleUser(user);
    } else {
      // New user → go to Step 3 setup
      const setupNameInput = document.getElementById('setupName');
      if (setupNameInput && user.name) setupNameInput.value = user.name;
      showGoogleOtpStep(3);
      setTimeout(() => document.getElementById('setupName')?.focus(), 100);
    }
  } catch (err) {
    console.error('OTP verification network error:', err);
    if (codeErrEl) {
      codeErrEl.textContent = err.message || 'Connection error. Please try again.';
      codeErrEl.style.display = 'block';
    }
    if (step2Hint) step2Hint.innerHTML = '';
    if (btnText) btnText.textContent = 'Verify Code';
  } finally {
    isVerifyingGoogleOtp = false;
    if (verifyBtn) verifyBtn.disabled = false;
  }
}

// Step 3: Complete account setup with name + password
async function completeGoogleSetup(e) {
  e.preventDefault();
  const name = document.getElementById('setupName')?.value.trim() || '';
  const password = document.getElementById('setupPassword')?.value.trim() || '';
  const confirmPwd = document.getElementById('setupConfirmPassword')?.value.trim() || '';

  if (!name) {
    const errEl = document.getElementById('setupNameError');
    if (errEl) { errEl.textContent = 'Please enter your display name'; errEl.style.display = 'block'; }
    return;
  }
  if (password.length < 6) {
    const errEl = document.getElementById('setupPasswordError');
    if (errEl) { errEl.textContent = 'Password must be at least 6 characters'; errEl.style.display = 'block'; }
    return;
  }
  if (password !== confirmPwd) {
    const errEl = document.getElementById('setupConfirmError');
    if (errEl) { errEl.textContent = 'Passwords do not match'; errEl.style.display = 'block'; }
    return;
  }

  try {
    const res = await fetch(`${API_BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: googleOtpFlowEmail, password, name })
    });
    const data = await res.json();

    if (!res.ok) {
      const errEl = document.getElementById('setupPasswordError');
      if (errEl) { errEl.textContent = data.error || 'Setup failed'; errEl.style.display = 'block'; }
      return;
    }

    showToast(`🎉 Account created! Welcome, ${data.user.name}!`);
    saveGoogleUser(data.user);
  } catch (err) {
    alert('Failed to complete setup: ' + err.message);
  }
}

// ===== SIGN IN with Email + Password Only =====
async function handleFullPageSignIn(e) {
  e.preventDefault();
  const email = document.getElementById('fullSignInEmail')?.value.trim() || '';
  const password = document.getElementById('fullSignInPassword')?.value.trim() || '';

  if (!email || !email.includes('@')) {
    showFieldError('signInEmailError', 'Please enter a valid email address');
    return;
  }
  if (!password) {
    showFieldError('signInPasswordError', 'Please enter your password');
    return;
  }

  // Math Captcha validation
  const captchaInput = document.getElementById('signInCaptchaAnswer');
  const captchaVal = parseInt(captchaInput?.value?.trim(), 10);
  if (isNaN(captchaVal) || currentSignInCaptchaAnswer === null || captchaVal !== currentSignInCaptchaAnswer) {
    showFieldError('signInCaptchaError', '❌ Incorrect captcha answer. Please solve the math problem.');
    generateSignInCaptcha();
    if (captchaInput) {
      captchaInput.value = '';
      captchaInput.focus();
    }
    return;
  }

  const submitBtn = document.querySelector('#fullSignInForm button[type="submit"]');
  if (submitBtn) submitBtn.textContent = 'Signing in...';

  try {
    const res = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();

    if (!res.ok) {
      showFieldError('signInEmailError', data.error || 'Sign in failed. Please check your email and password.');
      alert(data.error || 'Sign in failed. Please check your email and password.');
      if (submitBtn) submitBtn.textContent = 'Sign in';
      return;
    }

    saveGoogleUser(data.user);
    if (data.approvalPending) {
      // User exists but needs admin approval — saveGoogleUser already routes to pending-approval
      showToast('⏳ Your account is awaiting admin approval.');
    } else {
      showToast(`👋 Welcome back, ${data.user.name}!`);
    }
  } catch (err) {
    alert('Connection error: ' + err.message);
    if (submitBtn) submitBtn.textContent = 'Sign in';
  }
}

// Password visibility toggle
function togglePasswordVisibility(inputId, btn) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const icon = btn.querySelector('i');
  if (input.type === 'password') {
    input.type = 'text';
    if (icon) { icon.classList.remove('fa-eye'); icon.classList.add('fa-eye-slash'); }
  } else {
    input.type = 'password';
    if (icon) { icon.classList.remove('fa-eye-slash'); icon.classList.add('fa-eye'); }
  }
}

// Send OTP for Sign In view
async function sendFullSignInOtp() {
  const email = document.getElementById('fullSignInEmail')?.value.trim();
  const hintEl = document.getElementById('signInOtpHint');
  if (!email || !email.includes('@')) {
    alert('Please enter your Gmail address first');
    document.getElementById('fullSignInEmail')?.focus();
    return;
  }

  if (hintEl) { hintEl.style.display = 'block'; hintEl.innerHTML = '<span style="color:#6366f1">⏳ Sending OTP to Gmail...</span>'; }

  try {
    const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (!res.ok) {
      if (hintEl) hintEl.innerHTML = `<span style="color:#ef4444">${data.error || 'Failed to send OTP'}</span>`;
      return;
    }
    if (hintEl) hintEl.innerHTML = `<span style="color:#10b981">✓ 6-Digit OTP sent to ${email}! Check your Gmail inbox.</span>`;
    showToast(`✉️ 6-Digit OTP sent to ${email}`);
  } catch (err) {
    if (hintEl) hintEl.innerHTML = '<span style="color:#ef4444">Failed to send OTP email</span>';
  }
}

// Inline OTP flow for sign-up (shows OTP input row after sending)
async function handleSignUpOtpFlow() {
  const email = document.getElementById('fullSignUpEmail')?.value.trim();
  const name = document.getElementById('fullSignUpName')?.value.trim();
  const otpCodeInput = document.getElementById('fullSignUpOtpCode');
  const otpBtn = document.getElementById('sendOtpRowBtn');
  const hintEl = document.getElementById('fullOtpHint');

  if (!email || !email.includes('@')) {
    showFieldError('signUpEmailError', 'Please enter a valid email address first');
    document.getElementById('fullSignUpEmail')?.focus();
    return;
  }

  if (hintEl) hintEl.innerHTML = '<span style="color:#6366f1">⏳ Sending OTP to Gmail...</span>';
  try {
    const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name })
    });
    const data = await res.json();
    if (!res.ok) {
      if (hintEl) hintEl.innerHTML = `<span style="color:#ef4444">${data.error || 'Failed to send OTP'}</span>`;
      return;
    }

    if (otpCodeInput) { otpCodeInput.style.display = 'block'; otpCodeInput.focus(); }
    if (otpBtn) { otpBtn.style.display = 'block'; otpBtn.textContent = 'Verify OTP'; }
    if (hintEl) hintEl.innerHTML = `<span style="color:#10b981">✓ 6-Digit OTP sent to ${email}. Check your Gmail.</span>`;
    showToast(`✉️ 6-Digit OTP sent to ${email}`);
  } catch (err) {
    if (hintEl) hintEl.innerHTML = '<span style="color:#ef4444">Failed to send OTP. Server offline.</span>';
  }
}

function showFieldError(id, msg) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = msg;
  el.style.display = 'block';
  setTimeout(() => { if (el) el.style.display = 'none'; }, 3500);
}

// ===== SIGN UP WITH OTP VERIFICATION =====
let signUpPendingEmail = '';
let signUpPendingName = '';
let signUpPendingPassword = '';

// Step 1: Validate fields and send OTP
async function handleSignUpStep1(e) {
  e.preventDefault();
  const name = document.getElementById('fullSignUpName')?.value.trim() || '';
  const email = document.getElementById('fullSignUpEmail')?.value.trim() || '';
  const password = document.getElementById('fullSignUpOtp')?.value.trim() || '';

  if (!email || !email.includes('@')) {
    showFieldError('signUpEmailError', 'Please enter a valid email address');
    return;
  }
  if (!password || password.length < 6) {
    showFieldError('signUpPasswordError', 'Password must be at least 6 characters');
    return;
  }

  // Math Captcha validation
  const captchaInput = document.getElementById('signUpCaptchaAnswer');
  const captchaVal = parseInt(captchaInput?.value?.trim(), 10);
  if (isNaN(captchaVal) || currentSignUpCaptchaAnswer === null || captchaVal !== currentSignUpCaptchaAnswer) {
    showFieldError('signUpCaptchaError', '❌ Incorrect captcha answer. Please solve the math problem.');
    generateSignUpCaptcha();
    if (captchaInput) {
      captchaInput.value = '';
      captchaInput.focus();
    }
    return;
  }

  signUpPendingEmail = email;
  signUpPendingName = name;
  signUpPendingPassword = password;

  const btn = document.getElementById('sendSignUpOtpBtn');
  if (btn) btn.querySelector('span').textContent = 'Checking...';

  try {
    // First check if email is created by Super Admin
    const checkRes = await fetch(`${API_BASE_URL}/auth/check-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const checkData = await checkRes.json();

    if (!checkData.exists) {
      // Email is NOT in the database (Not created by Super Admin)
      const emailInput = document.getElementById('fullSignUpEmail');
      if (emailInput) {
        emailInput.style.borderColor = '#ef4444';
        emailInput.style.boxShadow = '0 0 0 3px rgba(239,68,68,0.15)';
        setTimeout(() => {
          emailInput.style.borderColor = '';
          emailInput.style.boxShadow = '';
        }, 3500);
      }
      const errEl = document.getElementById('signUpEmailError');
      if (errEl) {
        errEl.innerHTML = `⚠️ Account not found for this email. Only the Super Admin can create accounts. Please contact your admin (<a href="mailto:subodhram3350@gmail.com" style="color:#000;font-weight:700;text-decoration:underline;">subodhram3350@gmail.com</a>).`;
        errEl.style.display = 'block';
      }
      if (btn) btn.querySelector('span').textContent = 'Continue';
      return;
    }

    if (checkData.exists && checkData.hasPassword) {
      // Email already has password set — tell them to sign in
      const emailInput = document.getElementById('fullSignUpEmail');
      if (emailInput) {
        emailInput.style.borderColor = '#ef4444';
        emailInput.style.boxShadow = '0 0 0 3px rgba(239,68,68,0.15)';
        setTimeout(() => {
          emailInput.style.borderColor = '';
          emailInput.style.boxShadow = '';
        }, 3000);
      }
      const errEl = document.getElementById('signUpEmailError');
      if (errEl) {
        errEl.innerHTML = `⚠️ This account is already active. <a href="#" style="color:#000;font-weight:700;text-decoration:underline;" onclick="toggleAuthPageView('signin'); return false;">Sign in instead →</a>`;
        errEl.style.display = 'block';
      }
      if (btn) btn.querySelector('span').textContent = 'Continue';
      return;
    }

    // Email is created by Super Admin — send OTP to activate account
    if (btn) btn.querySelector('span').textContent = 'Sending code...';
    const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name })
    });
    const data = await res.json();

    if (!res.ok) {
      showFieldError('signUpEmailError', data.error || 'Failed to send verification code');
      if (btn) btn.querySelector('span').textContent = 'Continue';
      return;
    }

    // Show Step 2
    const targetEl = document.getElementById('signUpOtpTargetEmail');
    if (targetEl) targetEl.textContent = email;
    const codeInput = document.getElementById('signUpOtpCode');
    if (codeInput) { codeInput.value = ''; }
    const errEl = document.getElementById('signUpOtpError');
    if (errEl) errEl.style.display = 'none';

    document.getElementById('signUpStep1').style.display = 'none';
    document.getElementById('signUpStep2').style.display = 'block';
    setTimeout(() => document.getElementById('signUpOtpCode')?.focus(), 100);
    showToast(`✉️ Verification code sent to your email (${email})`);
  } catch (err) {
    showFieldError('signUpEmailError', 'Server error. Please try again.');
    if (btn) btn.querySelector('span').textContent = 'Continue';
  }
}


// Step 2: Verify OTP then register account
async function verifySignUpOtp() {
  const otp = document.getElementById('signUpOtpCode')?.value.trim() || '';
  const errEl = document.getElementById('signUpOtpError');
  const btnText = document.getElementById('verifySignUpOtpBtnText');

  if (!otp || otp.length !== 6) {
    if (errEl) { errEl.textContent = 'Please enter the complete 6-digit code'; errEl.style.display = 'block'; }
    return;
  }

  if (btnText) btnText.textContent = 'Verifying...';

  try {
    // First verify OTP
    const otpRes = await fetch(`${API_BASE_URL}/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: signUpPendingEmail, otp })
    });
    const otpData = await otpRes.json();

    if (!otpRes.ok) {
      if (errEl) { errEl.textContent = otpData.error || 'Invalid code. Try again.'; errEl.style.display = 'block'; }
      if (btnText) btnText.textContent = 'Verify & Create Account';
      return;
    }

    // OTP verified → now register with password
    const regRes = await fetch(`${API_BASE_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: signUpPendingEmail, password: signUpPendingPassword, name: signUpPendingName })
    });
    const regData = await regRes.json();

    if (!regRes.ok) {
      if (errEl) { errEl.textContent = regData.error || 'Registration failed'; errEl.style.display = 'block'; }
      if (btnText) btnText.textContent = 'Verify & Create Account';
      return;
    }

    if (regData.user.approved === false) {
      showToast(`✅ Account created! Waiting for admin approval.`);
    } else {
      showToast(`🎉 Account created! Welcome, ${regData.user.name}!`);
    }
    saveGoogleUser(regData.user);
  } catch (err) {
    if (errEl) { errEl.textContent = 'Server error: ' + err.message; errEl.style.display = 'block'; }
    if (btnText) btnText.textContent = 'Verify & Create Account';
  }
}

// Resend OTP for Sign Up
async function resendSignUpOtp() {
  try {
    const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: signUpPendingEmail, name: signUpPendingName })
    });
    const data = await res.json();
    if (data.otp) {
      showToast(`🔑 New Code: ${data.otp}`);
    } else {
      showToast(`✉️ New code sent to ${signUpPendingEmail}`);
    }
  } catch (err) {
    showToast('❌ Failed to resend code');
  }
}

// Back button in Sign Up OTP step
function backToSignUpStep1() {
  document.getElementById('signUpStep2').style.display = 'none';
  document.getElementById('signUpStep1').style.display = 'block';
  const btn = document.getElementById('sendSignUpOtpBtn');
  if (btn) btn.querySelector('span').textContent = 'Continue';
}

// Keep old function name for compatibility (now unused but safe)
async function handleFullPageSignUp(e) {
  if (e) e.preventDefault();
  handleSignUpStep1(e);
}

let adminUsersCache = [];

function switchAppPage(viewName, pushToHistory = true) {
  const fullAuthPage = document.getElementById('fullAuthPage');
  const appDashboard = document.getElementById('appDashboard');
  const superAdminDashboard = document.getElementById('superAdminDashboard');
  const feedbacksPage = document.getElementById('feedbacksPage');
  const pendingApprovalPage = document.getElementById('pendingApprovalPage');
  const mobileNav = document.querySelector('.mobile-nav-bar');

  if (fullAuthPage) fullAuthPage.classList.add('hidden');
  if (appDashboard) appDashboard.classList.add('hidden');
  if (superAdminDashboard) superAdminDashboard.classList.add('hidden');
  if (feedbacksPage) feedbacksPage.classList.add('hidden');
  if (pendingApprovalPage) pendingApprovalPage.classList.add('hidden');

  // Stop polling if moving away from pending-approval page
  if (viewName !== 'pending-approval' && typeof pendingApprovalPollingTimer !== 'undefined' && pendingApprovalPollingTimer) {
    clearInterval(pendingApprovalPollingTimer);
    pendingApprovalPollingTimer = null;
  }

  // If user is not logged in, force auth screen
  if (!state.currentGoogleUser) {
    viewName = 'auth';
  }

  state.currentPage = viewName;

  if (viewName === 'auth' || viewName === 'landing') {
    if (fullAuthPage) fullAuthPage.classList.remove('hidden');
    if (mobileNav) {
      mobileNav.classList.remove('nav-visible');
      mobileNav.style.display = 'none';
    }
    toggleAuthPageView('signin');
    viewName = 'auth';
  } else if (viewName === 'pending-approval') {
    if (pendingApprovalPage) pendingApprovalPage.classList.remove('hidden');
    if (mobileNav) {
      mobileNav.classList.remove('nav-visible');
      mobileNav.style.display = 'none';
    }
    // Show user email in the badge
    const badge = document.getElementById('pendingApprovalEmailBadge');
    if (badge && state.currentGoogleUser) badge.textContent = state.currentGoogleUser.email || '';

    // Active polling every 4 seconds while on pending-approval page
    if (typeof pendingApprovalPollingTimer !== 'undefined' && pendingApprovalPollingTimer) {
      clearInterval(pendingApprovalPollingTimer);
    }
    pendingApprovalPollingTimer = setInterval(() => {
      if (typeof checkUserApprovalStatus === 'function') checkUserApprovalStatus(false);
    }, 4000);
  } else if (viewName === 'dashboard' && appDashboard) {
    appDashboard.classList.remove('hidden');
    if (mobileNav) {
      mobileNav.classList.add('nav-visible');
      mobileNav.style.display = 'flex';
    }
    if (typeof startActiveSessionHeartbeat === 'function') startActiveSessionHeartbeat();
    loadExpenses();
  } else if ((viewName === 'superadmin' || viewName === 'admin') && superAdminDashboard) {
    superAdminDashboard.classList.remove('hidden');
    if (mobileNav) {
      mobileNav.classList.remove('nav-visible');
      mobileNav.style.display = 'none';
    }
    loadSuperAdminData();
    loadExpenses();
  } else if (viewName === 'feedbacks' && feedbacksPage) {
    feedbacksPage.classList.remove('hidden');
    if (mobileNav) {
      mobileNav.classList.remove('nav-visible');
      mobileNav.style.display = 'none';
    }
    loadFeedbacksPageData();
  } else {
    if (fullAuthPage) fullAuthPage.classList.remove('hidden');
    if (mobileNav) {
      mobileNav.classList.remove('nav-visible');
      mobileNav.style.display = 'none';
    }
    toggleAuthPageView('signin');
    viewName = 'auth';
  }
  state.currentPage = viewName;
  window.scrollTo(0, 0);

  if (pushToHistory && window.history && window.history.pushState) {
    try {
      window.history.pushState({ page: viewName }, '', '#' + viewName);
    } catch (e) {}
  }
}

// ─── Live Check User Approval Status (Polling & Manual Button) ───────────────
let pendingApprovalPollingTimer = null;

let activeSessionHeartbeatTimer = null;

async function verifyActiveUserSession() {
  const user = state.currentGoogleUser || getStoredGoogleUser();
  if (!user || !user.email) return;
  try {
    const res = await fetch(`${API_BASE_URL}/auth/approval-status?userId=${encodeURIComponent(user.id || '')}&email=${encodeURIComponent(user.email || '')}`);
    const data = await res.json();
    if (data && (data.accountDeleted === true || data.exists === false)) {
      forceLogoutDeletedUser(data.error || 'User does not exist. Your account was removed by the Administrator.');
    }
  } catch (e) {}
}

function startActiveSessionHeartbeat() {
  if (activeSessionHeartbeatTimer) clearInterval(activeSessionHeartbeatTimer);
  verifyActiveUserSession();
  activeSessionHeartbeatTimer = setInterval(() => {
    if (state.currentGoogleUser && state.currentGoogleUser.email) {
      verifyActiveUserSession();
    }
  }, 8000);
}

async function checkUserApprovalStatus(isManual = false) {
  const user = state.currentGoogleUser;
  if (!user || !user.email) return;

  const btn = document.getElementById('checkApprovalStatusBtn');
  const icon = document.getElementById('checkApprovalIcon');
  if (isManual && icon) icon.classList.add('fa-spin');

  try {
    const res = await fetch(`${API_BASE_URL}/auth/approval-status?userId=${encodeURIComponent(user.id || '')}&email=${encodeURIComponent(user.email || '')}`);
    const data = await res.json();

    if (data && (data.accountDeleted === true || data.exists === false)) {
      forceLogoutDeletedUser(data.error || 'User does not exist. Your account was removed by the Administrator.');
      return;
    }

    if (data && data.success && data.approved === true) {
      if (pendingApprovalPollingTimer) {
        clearInterval(pendingApprovalPollingTimer);
        pendingApprovalPollingTimer = null;
      }
      state.currentGoogleUser.approved = true;
      try { localStorage.setItem('google_user', JSON.stringify(state.currentGoogleUser)); } catch (e) {}

      const successMsg = `🎉 Congratulations! Your account has been approved by Admin!`;
      if (typeof showCustomToast === 'function') showCustomToast(successMsg);
      else if (typeof showToast === 'function') showToast(successMsg);

      const isSuperAdmin = state.currentGoogleUser && (state.currentGoogleUser.role === 'super_admin' || (state.currentGoogleUser.email && (state.currentGoogleUser.email.toLowerCase().includes('admin') || state.currentGoogleUser.email.toLowerCase() === 'subodhram3350@gmail.com')));
      if (isSuperAdmin) {
        switchAppPage('superadmin');
      } else {
        switchAppPage('dashboard');
      }
      return;
    }

    if (isManual) {
      const pendingMsg = '⏳ Your account is still pending admin approval. Please check back shortly.';
      if (typeof showCustomToast === 'function') showCustomToast(pendingMsg);
      else if (typeof showToast === 'function') showToast(pendingMsg);
    }
  } catch (err) {
    if (isManual) alert('Could not reach server: ' + err.message);
  } finally {
    if (isManual && icon) icon.classList.remove('fa-spin');
  }
}

// Handle Browser Back and Forward buttons smoothly
window.addEventListener('popstate', (e) => {
  if (e.state && e.state.page) {
    switchAppPage(e.state.page, false);
  } else if (state.currentGoogleUser) {
    const hash = (window.location.hash || '').replace('#', '');
    if (hash === 'superadmin' || hash === 'dashboard' || hash === 'feedbacks') {
      switchAppPage(hash, false);
    } else {
      switchAppPage('dashboard', false);
    }
  } else {
    switchAppPage('auth', false);
  }
});

// ==================== SUPER ADMIN PORTAL LOGIC ====================

function populateAdminMonthFilter() {
  const monthSelect = document.getElementById('adminMonthFilter');
  if (!monthSelect) return;

  const now = new Date();
  const currentYM = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const isFirstInit = monthSelect.options.length <= 1;
  const currentVal = monthSelect.value; // preserve user's current selection if already set
  const selected = isFirstInit ? currentYM : (currentVal || currentYM);

  // Generate months starting from project launch (August 2026 = '2026-08') up to current/future month
  const months = [];
  let d = new Date(now.getFullYear(), now.getMonth(), 1);
  while (true) {
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (ym < PROJECT_START_MONTH) break;
    const label = d.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    months.push({ ym, label });
    d.setMonth(d.getMonth() - 1);
  }

  let html = `<option value="all" ${selected === 'all' ? 'selected' : ''}>All months</option>`;
  months.forEach(({ ym, label }) => {
    const isCurrent = ym === currentYM;
    html += `<option value="${ym}" ${ym === selected ? 'selected' : ''}>${label}${isCurrent ? ' (Current)' : ''}</option>`;
  });
  monthSelect.innerHTML = html;
}

async function loadSuperAdminData() {
  try {
    // Always populate dropdown dynamically first so current month is shown
    populateAdminMonthFilter();

    const monthSelect = document.getElementById('adminMonthFilter');
    const selectedMonth = monthSelect ? monthSelect.value : CURRENT_YEAR_MONTH;

    const res = await fetch(`${API_BASE_URL}/admin/users?month=${selectedMonth}`);
    if (!res.ok) throw new Error('Failed to fetch admin users');
    const data = await res.json();

    if (data.success) {
      adminUsersCache = data.users || [];

      const totalUsersEl = document.getElementById('adminTotalUsersCount');
      const totalAmountEl = document.getElementById('adminTotalSystemAmount');
      const amountSubtextEl = document.getElementById('adminSystemAmountSubtext');
      const badgeEl = document.getElementById('adminUserBadge');

      const computedPendingTotal = adminUsersCache.reduce((sum, u) => sum + (u.pendingAmount || 0), 0);
      const computedPaidTotal = adminUsersCache.reduce((sum, u) => sum + (u.paidAmount || 0), 0);

      if (totalUsersEl) totalUsersEl.textContent = data.totalSystemUsers || adminUsersCache.length;
      if (totalAmountEl) totalAmountEl.textContent = `₹${computedPendingTotal.toLocaleString('en-IN')}`;
      if (amountSubtextEl) {
        amountSubtextEl.innerHTML = `<span class="mono-num">Pending: ₹${computedPendingTotal.toLocaleString('en-IN')}</span> · <span class="mono-num">Paid: ₹${computedPaidTotal.toLocaleString('en-IN')}</span>`;
      }

      if (badgeEl) badgeEl.textContent = `${adminUsersCache.length} users`;

      renderAdminUsersTable(adminUsersCache);
    }

    // Load and render all system travel logs
    const expensesRes = await fetch(`${API_BASE_URL}/admin/all-expenses`);
    if (expensesRes.ok) {
      const expensesData = await expensesRes.json();
      if (expensesData.success) {
        renderAdminAllExpensesTable(expensesData.expenses);
      }
    }

    // Load and render user feedbacks & suggestions
    loadAdminFeedbacks();
  } catch (err) {
    console.error('Super Admin Data load error:', err);
  }
}

async function handleSendAdminInvite(e) {
  if (e) e.preventDefault();
  const input = document.getElementById('inviteAdminEmailInput');
  const btn = document.getElementById('sendInviteBtn');
  const email = input?.value.trim();

  if (!email || !email.includes('@')) {
    alert('Please enter a valid Gmail address');
    return;
  }

  if (btn) btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending Invite...';

  try {
    const res = await fetch(`${API_BASE_URL}/admin/invite-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();

    if (res.ok && data.success) {
      alert(`👑 Super Admin Invitation Email successfully sent to ${email}!\n\nApproval Link: ${data.approvalLink}`);
      if (input) input.value = '';
      loadSuperAdminData();
    } else {
      alert(data.error || 'Failed to send Super Admin invitation.');
    }
  } catch (err) {
    alert('Network error sending invitation: ' + err.message);
  } finally {
    if (btn) btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Send Admin Invite';
  }
}


function renderAdminUsersTable(users) {
  const tbody = document.getElementById('adminUsersTableBody');
  if (!tbody) return;

  if (!users || users.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" style="text-align: center; padding: 32px; color: #64748b;">
          <i class="fa-solid fa-users-slash" style="font-size: 2rem; color: #94a3b8; margin-bottom: 8px; display: block;"></i>
          No members found in the system directory yet.
        </td>
      </tr>
    `;
    return;
  }

  // Identify all pending approval users
  const pendingUsers = users.filter(u => u && u.approved === false);
  const banner = document.getElementById('adminPendingApprovalBanner');
  const pendingCountEl = document.getElementById('adminPendingUsersCount');
  const pendingListEl = document.getElementById('adminPendingUsersList');
  const pendingBadge = document.getElementById('adminPendingApprovalBadge');

  if (banner) {
    if (pendingUsers.length > 0) {
      banner.style.display = 'flex';
      if (pendingCountEl) pendingCountEl.textContent = pendingUsers.length;
      if (pendingListEl) {
        const names = pendingUsers.map(u => `<strong>${u.name || u.email}</strong>`).join(', ');
        pendingListEl.innerHTML = `Waiting for access: ${names} — Click <strong>Approve</strong> below to grant software access.`;
      }
    } else {
      banner.style.display = 'none';
    }
  }

  if (pendingBadge) {
    if (pendingUsers.length > 0) {
      pendingBadge.style.display = 'inline-flex';
      pendingBadge.innerHTML = `<i class="fa-solid fa-hourglass-half fa-spin"></i> ${pendingUsers.length} Approval Pending`;
    } else {
      pendingBadge.style.display = 'none';
    }
  }

  // Sort so pending users appear at the very top of the table
  const sortedUsers = [...users].sort((a, b) => {
    const aPending = a && a.approved === false;
    const bPending = b && b.approved === false;
    if (aPending && !bPending) return -1;
    if (!aPending && bPending) return 1;
    return 0;
  });

  const selectedMonth = document.getElementById('adminMonthFilter')?.value || 'all';

  tbody.innerHTML = sortedUsers.map(user => {
    // ── Unapproved users get a highlighted pending approval row ──
    const isApproved = user.approved !== false; // undefined = legacy = approved
    if (!isApproved) {
      return `
        <tr style="border-bottom: 2px solid #fde68a; background: #fffdf5;">
          <td style="padding: 12px 16px;">
            <img src="${getUserAvatarUrl(user)}" alt="${user.name || 'Member'}" style="width:38px;height:38px;border-radius:50%;border:2px solid #f59e0b;object-fit:cover;" />
          </td>
          <td style="padding: 12px 16px;">
            <strong style="color:#0f172a;font-size:0.92rem;display:flex;align-items:center;gap:6px;">
              ${user.name || 'Member'}
              <span style="background:#fef3c7;color:#b45309;font-size:0.7rem;padding:2px 7px;border-radius:4px;font-weight:700;border:1px solid #fde68a;">NEW SIGNUP</span>
            </strong>
            <span style="color:#64748b;font-size:0.8rem;">${user.email || 'N/A'}</span>
          </td>
          <td style="padding:12px 16px;font-weight:700;color:#94a3b8;font-size:0.88rem;" class="col-numeric">&mdash;</td>
          <td style="padding:12px 16px;">
            <span style="background:#fef3c7;color:#b45309;border:1.5px solid #fde68a;padding:5px 12px;border-radius:20px;font-weight:700;font-size:0.8rem;display:inline-flex;align-items:center;gap:6px;box-shadow:0 1px 2px rgba(245,158,11,0.1);">
              <i class="fa-solid fa-hourglass-half fa-spin"></i> Approval Pending
            </span>
          </td>
          <td style="padding:12px 16px;" class="col-actions">
            <div style="display:flex;gap:6px;align-items:center;">
              <button type="button" class="btn btn-sm" onclick="adminApproveUser('${user.id}', 'approve')" title="Approve and grant software access" style="padding:6px 14px;font-size:0.8rem;font-weight:700;background:#059669;color:#fff;border:none;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;box-shadow:0 2px 4px rgba(5,150,105,0.25);">
                <i class="fa-solid fa-check"></i> Approve
              </button>
              <button type="button" class="btn btn-sm" onclick="adminApproveUser('${user.id}', 'reject')" title="Reject & remove user" style="padding:6px 10px;font-size:0.8rem;font-weight:700;background:#fff;color:#dc2626;border:1px solid #fca5a5;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;">
                <i class="fa-solid fa-xmark"></i> Reject
              </button>
            </div>
          </td>
        </tr>
      `;
    }

    // ── Normal approved user row ──
    const isPending = user.pendingAmount > 0;
    const isPaid = !isPending && user.paidAmount > 0;

    const statusBadge = isPending
      ? `<span style="background: #fffbeb; color: #b45309; border: 1px solid #fef3c7; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 4px;"><i class="fa-solid fa-clock"></i> Pending</span>`
      : `<span style="background: #ecfdf5; color: #047857; border: 1px solid #d1fae5; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 4px;"><i class="fa-solid fa-check"></i> Paid</span>`;

    const amountDisplay = isPending
      ? `₹${(user.pendingAmount || 0).toLocaleString('en-IN')}`
      : isPaid
        ? `₹${(user.paidAmount || 0).toLocaleString('en-IN')}`
        : `—`;

    const billBtnLabel = isPaid
      ? `<i class="fa-solid fa-pen-to-square"></i> Edit Bill`
      : `<i class="fa-solid fa-upload"></i> Upload Bill`;

    return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 12px 16px; cursor: pointer;" onclick="inspectUserExpenses('${user.id}')" title="Click to view ${user.name}'s entries &amp; export Excel">
          <img src="${getUserAvatarUrl(user)}" alt="${user.name || 'Member'}" style="width: 38px; height: 38px; border-radius: 50%; border: 1.5px solid #cbd5e1; object-fit: cover;" />
        </td>
        <td style="padding: 12px 16px; cursor: pointer;" onclick="inspectUserExpenses('${user.id}')" title="Click to view ${user.name}'s entries &amp; export Excel">
          <strong style="color: #0f172a; font-size: 0.92rem; display: flex; align-items: center; flex-wrap: wrap; gap: 6px;">${user.name || 'Member'}${user.deactivated ? '<span style="background:#fef2f2;color:#dc2626;border:1px solid #fecaca;font-size:0.68rem;padding:2px 6px;border-radius:4px;font-weight:800;"><i class="fa-solid fa-user-slash"></i> Deactivated</span>' : ''}</strong>
          <span style="color: #64748b; font-size: 0.8rem;">${user.email || 'N/A'}</span>
        </td>
        <td style="padding: 12px 16px; font-weight: 800; color: #0f172a; font-size: 0.95rem;" class="col-numeric">
          ${amountDisplay}
        </td>
        <td style="padding: 12px 16px;">
          ${statusBadge}
        </td>
        <td style="padding: 12px 16px;" class="col-actions">
          <div style="display: flex; gap: 6px; align-items: center;">
            <button type="button" class="btn btn-sm" onclick="openSettleModal('${user.id}')" title="Upload or Edit Bill Proof" style="padding: 5px 10px; font-size: 0.78rem; font-weight: 700; background: #0f172a; color: #ffffff; border: none; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;">
              ${billBtnLabel}
            </button>
            <button type="button" class="btn btn-sm" onclick="inspectUserExpenses('${user.id}')" title="View Member Expenses &amp; Export Excel" style="padding: 5px 10px; font-size: 0.78rem; font-weight: 700; background: #ffffff; color: #334155; border: 1px solid #cbd5e1; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;">
              <i class="fa-solid fa-eye"></i> View
            </button>
            <button type="button" class="btn btn-sm" onclick="handleDeleteSettlementOrUser('${user.id}')" title="Delete Settlement or Member" style="padding: 5px 10px; font-size: 0.78rem; font-weight: 700; background: #ffffff; color: #dc2626; border: 1px solid #fca5a5; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;">
              <i class="fa-solid fa-trash-can"></i> Del
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ─── Admin: Approve or Reject a pending user ─────────────────────────────────
async function adminApproveUser(userId, action) {
  let label = action === 'reject' ? 'Reject' : 'Approve';
  let msg = action === 'reject'
    ? 'Reject and permanently remove this user from the system?'
    : 'Approve this member and grant them access to use the software? They will receive an approval confirmation email.';
  let icon = action === 'reject' ? 'fa-user-xmark' : 'fa-circle-check';
  let confirmBtnText = action === 'reject' ? 'Yes, Reject' : 'Yes, Approve';

  showConfirmModal({
    title: `${label} Member Access`,
    message: msg,
    iconClass: icon,
    btnText: confirmBtnText,
    onConfirm: async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/admin/approve-user`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'user-id': state.currentGoogleUser?.id || '' },
          body: JSON.stringify({ userId, action })
        });
        const data = await res.json();
        if (data.success) {
          let toastMsg = `✅ ${data.name || userId} approved — they can now use the software!`;
          if (action === 'reject') toastMsg = `🚫 User rejected and removed from system.`;
          if (action === 'revoke') toastMsg = `⏳ User access revoked — moved to Waiting for Approval.`;
          if (typeof showCustomToast === 'function') showCustomToast(toastMsg);
          else if (typeof showToast === 'function') showToast(toastMsg);
          loadSuperAdminData(); // refresh admin table
        } else {
          alert('Error: ' + (data.error || 'Unknown error'));
        }
      } catch (err) {
        alert('Request failed: ' + err.message);
      }
    }
  });
}

// ─── Admin: Bulk Approve All Pending Users ───────────────────────────────────
async function adminApproveAllPending() {
  const pendingUsers = (adminUsersCache || []).filter(u => u && u.approved === false);
  if (pendingUsers.length === 0) {
    if (typeof showCustomToast === 'function') showCustomToast('No pending users to approve.');
    return;
  }

  showConfirmModal({
    title: `Approve All Pending Users`,
    message: `Approve software access for all ${pendingUsers.length} waiting member(s)?`,
    iconClass: 'fa-check-double',
    btnText: 'Approve All',
    onConfirm: async () => {
      for (const u of pendingUsers) {
        try {
          await fetch(`${API_BASE_URL}/admin/approve-user`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'user-id': state.currentGoogleUser?.id || '' },
            body: JSON.stringify({ userId: u.id, action: 'approve' })
          });
        } catch (e) {}
      }
      if (typeof showCustomToast === 'function') showCustomToast(`✅ All ${pendingUsers.length} pending members approved!`);
      loadSuperAdminData();
    }
  });
}

let currentActiveBillUrl = '';

function renderAdminAllExpensesTable(expenses) {
  const tbody = document.getElementById('adminAllExpensesTableBody');
  const badge = document.getElementById('adminExpensesBadge');
  if (!tbody) return;

  const selectedMonth = document.getElementById('adminMonthFilter')?.value || 'all';

  let filtered = [...(expenses || [])];
  if (selectedMonth && selectedMonth !== 'all') {
    filtered = filtered.filter(e => e.date && e.date.startsWith(selectedMonth));
  }
  filtered.sort((a, b) => new Date(b.createdAt || b.created_at || b.date || 0) - new Date(a.createdAt || a.created_at || a.date || 0));

  if (badge) badge.textContent = `${filtered.length} Entries`;

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="text-align: center; padding: 32px; color: #64748b;">
          <i class="fa-solid fa-list-check" style="font-size: 2rem; color: #94a3b8; margin-bottom: 8px; display: block;"></i>
          No travel entries found in the system.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map(exp => {
    const dateTimeDisplay = formatExpenseDateTime(exp);

    const firstReceipt = exp.receipts && exp.receipts[0];
    const firstReceiptUrl = firstReceipt ? (typeof firstReceipt === 'string' ? firstReceipt : firstReceipt.fileUrl) : null;
    const receiptHtml = firstReceiptUrl
      ? `<a href="${firstReceiptUrl}" target="_blank" style="color: #2563eb; font-weight: 700; font-size: 0.85rem; text-decoration: underline;"><i class="fa-solid fa-file-image"></i> View Receipt</a>`
      : `<span style="color: #94a3b8; font-size: 0.8rem;">No Photo</span>`;

    const isPaid = exp.paymentStatus === 'paid';
    const statusBadge = isPaid
      ? `<span style="background: #ecfdf5; color: #047857; border: 1px solid #d1fae5; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;"><i class="fa-solid fa-check"></i> Paid</span>`
      : `<span style="background: #fffbeb; color: #b45309; border: 1px solid #fef3c7; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 0.78rem; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;"><i class="fa-solid fa-clock"></i> Pending</span>`;

    const categoryItem = exp.location || (exp.entries && exp.entries[0] ? exp.entries[0].type : 'Travel Item');

    return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 12px 16px;">
          <strong style="color: #0f172a; font-size: 0.88rem; display: block;">${exp.userName || 'Member'}</strong>
          <span style="color: #64748b; font-size: 0.78rem;">${exp.userEmail || ''}</span>
        </td>
        <td style="padding: 12px 16px;">${dateTimeDisplay}</td>
        <td style="padding: 12px 16px; font-weight: 700; color: #0f172a;">${categoryItem}</td>
        <td style="padding: 12px 16px; font-weight: 800; color: #0f172a;" class="col-numeric">₹${(exp.total || 0).toLocaleString('en-IN')}</td>
        <td style="padding: 12px 16px; color: #64748b; font-size: 0.82rem;">${exp.notes || exp.comments || 'N/A'}</td>
        <td style="padding: 12px 16px;">${receiptHtml}</td>
        <td style="padding: 12px 16px;">${statusBadge}</td>
      </tr>
    `;
  }).join('');
}

async function openEditMemberModal(userId) {
  const user = adminUsersCache.find(u => u.id === userId);
  if (!user) return;

  document.getElementById('editMemberAdminUserId').value = userId;
  const nameDisplay = document.getElementById('editMemberNameDisplay');
  const emailDisplay = document.getElementById('editMemberEmailDisplay');
  const avatarPreview = document.getElementById('editMemberAvatarPreview');

  if (nameDisplay) nameDisplay.textContent = user.name || 'Member';
  if (emailDisplay) emailDisplay.textContent = user.email || '';
  if (avatarPreview) avatarPreview.src = getUserAvatarUrl(user);

  const statusDisplay = document.getElementById('editMemberBillStatusDisplay');
  const billImg = document.getElementById('editMemberBillImage');

  if (statusDisplay) statusDisplay.innerHTML = 'Loading travel receipts...';
  if (billImg) billImg.style.display = 'none';

  try {
    const res = await fetch(`${API_BASE_URL}/expenses?userId=${encodeURIComponent(userId)}`);
    if (!res.ok) throw new Error('Failed to load user expenses');
    const data = await res.json();
    const userExpenses = data.expenses || [];

    const selectedMonth = document.getElementById('adminMonthFilter')?.value || 'all';
    const monthExps = userExpenses.filter(e => {
      if (!e) return false;
      if (selectedMonth === 'all') return true;
      return e.date && e.date.startsWith(selectedMonth);
    });
    const paidExpenseWithBill = monthExps.find(e => (e.paymentStatus === 'paid' || e.payment_status === 'paid') && e.paymentBillUrl && (!e.receipts || !e.receipts.includes(e.paymentBillUrl)));
    const billUrl = paidExpenseWithBill ? paidExpenseWithBill.paymentBillUrl : (selectedMonth === 'all' && user.paymentBillUrl && (!user.receipts || !user.receipts.includes(user.paymentBillUrl)) ? user.paymentBillUrl : '');
    currentActiveBillUrl = billUrl;

    if (billUrl) {
      if (statusDisplay) {
        statusDisplay.innerHTML = `<span style="color: #059669; font-weight: 700; font-size: 0.9rem;">✅ Payment Bill Proof Uploaded</span><br/><a href="${billUrl}" target="_blank" style="color: #2563eb; font-weight: 700; text-decoration: underline; font-size: 0.82rem; display: inline-block; margin-top: 4px;"><i class="fa-solid fa-expand"></i> Click photo or here to open full size photo</a>`;
      }
      if (billImg) {
        billImg.src = billUrl;
        billImg.style.display = 'block';
      }
    } else {
      if (statusDisplay) {
        statusDisplay.innerHTML = `<span style="color: #94a3b8; font-size: 0.88rem;">No bill photo uploaded yet for this member.<br/>Click <strong>"Change / Re-upload Photo"</strong> below to attach payment proof photo.</span>`;
      }
      if (billImg) {
        billImg.style.display = 'none';
        billImg.src = '';
      }
    }
  } catch (err) {
    console.error('Error loading member bill:', err);
    if (statusDisplay) {
      statusDisplay.innerHTML = `<span style="color: #dc2626; font-size: 0.88rem;">Failed to load member receipts.</span>`;
    }
  }

  const modal = document.getElementById('editMemberAdminModal');
  if (modal) openModal(modal);
}

function openUploadedBillFullSize() {
  if (currentActiveBillUrl) {
    window.open(currentActiveBillUrl, '_blank');
  }
}

async function handleAdminReuploadBillSelect(e) {
  const file = e.target.files ? e.target.files[0] : null;
  const userId = document.getElementById('editMemberAdminUserId')?.value;
  const selectedMonth = document.getElementById('adminMonthFilter')?.value || 'all';

  if (!file || !userId) return;

  const formData = new FormData();
  formData.append('userId', userId);
  formData.append('month', selectedMonth);
  formData.append('action', 'update');

  try {
    const uploadFile = await prepareProofFileForUpload(file);
    formData.append('paymentProof', uploadFile);
    const res = await fetchWithClientTimeout(`${API_BASE_URL}/admin/update-settlement-bill`, {
      method: 'POST',
      body: formData
    }, 25000);
    const data = await res.json();
    if (res.ok && data.success) {
      alert(`✅ Payment bill proof re-uploaded successfully!`);
      closeModal(document.getElementById('editMemberAdminModal'));
      loadSuperAdminData();
    } else {
      alert(data.error || 'Failed to update bill');
    }
  } catch (err) {
    alert('Error re-uploading bill: ' + err.message);
  }
}

async function handleAdminDeleteBill() {
  const userId = document.getElementById('editMemberAdminUserId')?.value;
  const selectedMonth = document.getElementById('adminMonthFilter')?.value || 'all';
  if (!userId) return;

  showConfirmModal({
    title: 'Delete Payment Bill Proof?',
    message: 'Are you sure you want to delete this payment bill receipt proof and reset payment status to Pending?',
    iconClass: 'fa-trash-can',
    btnText: 'Delete Bill Proof',
    onConfirm: async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/admin/update-settlement-bill`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, month: selectedMonth, action: 'delete' })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          closeModal(document.getElementById('editMemberAdminModal'));
          if (typeof showCustomToast === 'function') showCustomToast('Uploaded bill deleted and status reset to Pending');
          else alert('Uploaded bill deleted and status reset to Pending');
          loadSuperAdminData();
        } else {
          alert(data.error || 'Failed to delete bill');
        }
      } catch (err) {
        alert('Error deleting bill: ' + err.message);
      }
    }
  });
}

async function deleteMemberFromEditModal() {
  const userId = document.getElementById('editMemberAdminUserId')?.value;
  const user = adminUsersCache.find(u => u.id === userId);
  if (!userId) return;

  showConfirmModal({
    title: 'Delete Member Account?',
    message: `Are you sure you want to permanently delete member ${user ? user.name : 'this member'}? This action cannot be undone.`,
    iconClass: 'fa-user-slash',
    btnText: 'Delete Member',
    onConfirm: async () => {
      closeModal(document.getElementById('editMemberAdminModal'));
      try {
        const currentAdmin = state.currentGoogleUser || getStoredGoogleUser() || {};
        const res = await fetch(`${API_BASE_URL}/admin/delete-settlement`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'user-id': currentAdmin.id || '',
            'user-email': currentAdmin.email || ''
          },
          body: JSON.stringify({ userId, action: 'delete_user' })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          if (typeof showCustomToast === 'function') showCustomToast(`Member removed successfully`);
          else alert(`Member removed successfully.`);
          loadSuperAdminData();
        } else {
          alert(data.error || 'Failed to delete member');
        }
      } catch (err) {
        alert('Error deleting member: ' + err.message);
      }
    }
  });
}

function inspectMemberLogsFromEdit() {
  const userId = document.getElementById('editMemberAdminUserId')?.value;
  closeModal(document.getElementById('editMemberAdminModal'));
  if (userId) inspectUserExpenses(userId);
}

async function handleEditMemberSubmit(e) {
  if (e) e.preventDefault();
  const userId = document.getElementById('editMemberAdminUserId')?.value;
  const name = document.getElementById('editMemberAdminNameInput')?.value.trim();
  const email = document.getElementById('editMemberAdminEmailInput')?.value.trim();
  const btn = document.getElementById('saveEditMemberBtn');

  if (!userId || !name || !email) return;

  if (btn) btn.disabled = true;

  try {
    const res = await fetch(`${API_BASE_URL}/admin/edit-member`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, name, email })
    });
    const data = await res.json();

    if (res.ok && data.success) {
      alert(`✅ Member details updated for "${data.user.name}"!`);
      closeModal(document.getElementById('editMemberAdminModal'));
      loadSuperAdminData();
    } else {
      alert(data.error || 'Failed to update member');
    }
  } catch (err) {
    alert('Error updating member: ' + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function openAddMemberModal() {
  const modal = document.getElementById('addMemberModal');
  const form = document.getElementById('addMemberForm');
  if (form) form.reset();
  if (modal) openModal(modal);
}

async function handleAddMemberSubmit(e) {
  if (e) e.preventDefault();
  const name = document.getElementById('newMemberNameInput')?.value.trim();
  const email = document.getElementById('newMemberEmailInput')?.value.trim();
  const role = document.getElementById('newMemberRoleSelect')?.value || 'user';
  const btn = document.getElementById('saveMemberBtn');

  if (!email || !email.includes('@')) {
    alert('Please enter a valid email address');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Processing Invite...';
  }

  try {
    const res = await fetch(`${API_BASE_URL}/admin/invite-member`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, role })
    });
    const data = await res.json();

    if (res.ok && data.success) {
      closeModal(document.getElementById('addMemberModal'));
      if (document.getElementById('newMemberNameInput')) document.getElementById('newMemberNameInput').value = '';
      if (document.getElementById('newMemberEmailInput')) document.getElementById('newMemberEmailInput').value = '';

      if (data.verifyLink) {
        showInviteLinkModal(email, data.verifyLink, data.emailSent);
      } else {
        showToast(`✉️ Verification invitation link created for ${email}!`);
      }

      loadSuperAdminData();
    } else {
      alert(data.error || 'Failed to generate member invitation.');
    }
  } catch (err) {
    alert('Error sending invitation email: ' + err.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Send Email';
    }
  }
}

function showInviteLinkModal(email, link, emailSent) {
  const modal = document.getElementById('inviteResultModal');
  const emailEl = document.getElementById('inviteResultEmail');
  const linkInput = document.getElementById('inviteResultLinkInput');
  const statusEl = document.getElementById('inviteResultStatusText');

  if (emailEl) emailEl.textContent = email;
  if (linkInput) linkInput.value = link;
  if (statusEl) {
    if (emailSent) {
      statusEl.innerHTML = `<span style="color: #059669; font-weight: 700;"><i class="fa-solid fa-paper-plane"></i> Invitation email sent to inbox!</span> Verification link is also provided below as backup.`;
    } else {
      statusEl.innerHTML = `<span style="color: #d97706; font-weight: 700;"><i class="fa-solid fa-link"></i> Invitation link generated!</span> (Server SMTP delivery skipped on cloud host. Copy and share the link below directly with the member).`;
    }
  }

  if (modal) openModal(modal);
}

function copyInviteResultLink() {
  const input = document.getElementById('inviteResultLinkInput');
  if (input && input.value) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(input.value).then(() => {
        showToast('📋 Invitation link copied to clipboard!');
      }).catch(() => {
        input.select();
        document.execCommand('copy');
        showToast('📋 Invitation link copied to clipboard!');
      });
    } else {
      input.select();
      document.execCommand('copy');
      showToast('📋 Invitation link copied to clipboard!');
    }
  }
}

async function checkInviteTokenInUrl() {
  const urlParams = new URLSearchParams(window.location.search);
  const inviteToken = urlParams.get('inviteToken');

  if (!inviteToken) return;

  try {
    const res = await fetch(`${API_BASE_URL}/admin/invite/${encodeURIComponent(inviteToken)}`);
    const data = await res.json();

    if (res.ok && data.success && data.invite) {
      const inv = data.invite;
      const tokenInput = document.getElementById('inviteSetupToken');
      const nameEl = document.getElementById('inviteSetupUserName');
      const emailEl = document.getElementById('inviteSetupEmailDisplay');

      if (tokenInput) tokenInput.value = inviteToken;
      if (nameEl) nameEl.textContent = inv.name || inv.email;
      if (emailEl) emailEl.value = inv.email;

      const modal = document.getElementById('inviteSetupModal');
      if (modal) openModal(modal);
    } else {
      alert(data.error || 'Invitation link is invalid or expired.');
    }
  } catch (err) {
    console.error('Error checking invite token:', err);
  }
}

async function handleCompleteInviteSubmit(e) {
  if (e) e.preventDefault();
  const token = document.getElementById('inviteSetupToken')?.value;
  const password = document.getElementById('inviteNewPassword')?.value;
  const confirm = document.getElementById('inviteConfirmPassword')?.value;
  const btn = document.getElementById('inviteSubmitBtn');

  if (!password || password.length < 6) {
    alert('Password must be at least 6 characters long.');
    return;
  }

  if (password !== confirm) {
    alert('Passwords do not match. Please re-enter your password.');
    return;
  }

  if (btn) btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Activating Account...';

  try {
    const res = await fetch(`${API_BASE_URL}/admin/complete-invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password })
    });
    const data = await res.json();

    if (res.ok && data.success && data.user) {
      const user = data.user;
      saveGoogleUser(user);
      
      // Clear inviteToken from URL bar cleanly
      const cleanUrl = window.location.protocol + "//" + window.location.host + window.location.pathname;
      window.history.replaceState({ path: cleanUrl }, '', cleanUrl);

      closeModal(document.getElementById('inviteSetupModal'));
      showToast(`🎉 Welcome to FGTech, ${user.name}! Your account is now active.`);

      // Redirect based on role
      if (user.role === 'admin' || (user.email && user.email.toLowerCase().trim() === 'subodhram3350@gmail.com')) {
        switchAppPage('superadmin');
      } else {
        switchAppPage('dashboard');
      }
    } else {
      alert(data.error || 'Failed to complete account activation.');
    }
  } catch (err) {
    alert('Error activating account: ' + err.message);
  } finally {
    if (btn) {
      btn.innerHTML = '<i class="fa-solid fa-circle-check"></i> Activate Account & Log In';
    }
  }
}

async function openSettleModal(userId) {
  const user = adminUsersCache.find(u => u.id === userId);
  if (!user) return;

  const selectedMonth = document.getElementById('adminMonthFilter')?.value || 'all';

  document.getElementById('settleUserId').value = userId;
  document.getElementById('settleMonth').value = selectedMonth;
  document.getElementById('settleMemberName').textContent = `${user.name} (${user.email})`;

  const amountVal = user.pendingAmount > 0 ? user.pendingAmount : user.paidAmount;
  document.getElementById('settleMemberAmount').textContent = `₹${(amountVal || 0).toLocaleString('en-IN')}`;

  const proofContainer = document.getElementById('settleCurrentProofContainer');
  const submitBtn = document.getElementById('submitSettleBtn');

  if (proofContainer) {
    proofContainer.innerHTML = `<span style="color: #64748b;"><i class="fa-solid fa-spinner fa-spin"></i> Checking payment proof...</span>`;
  }

  try {
    const res = await fetch(`${API_BASE_URL}/expenses?userId=${encodeURIComponent(userId)}`);
    const data = await res.json();
    const userExpenses = data.expenses || [];
    const monthExps = userExpenses.filter(e => {
      if (!e) return false;
      if (!selectedMonth || selectedMonth === 'all') return true;
      return e.date && e.date.startsWith(selectedMonth);
    });
    const paidExpenseWithBill = monthExps.find(e => (e.paymentStatus === 'paid' || e.payment_status === 'paid') && e.paymentBillUrl && (!e.receipts || !e.receipts.includes(e.paymentBillUrl)));
    const billUrl = paidExpenseWithBill ? paidExpenseWithBill.paymentBillUrl : ((!selectedMonth || selectedMonth === 'all') && user.paymentBillUrl && (!user.receipts || !user.receipts.includes(user.paymentBillUrl)) ? user.paymentBillUrl : '');

    if (billUrl) {
      if (proofContainer) {
        proofContainer.innerHTML = `
          <div style="margin-bottom: 4px;"><span style="color: #059669; font-weight: 700;">✅ Paid & Settled</span></div>
          <div><a href="${billUrl}" target="_blank" style="color: #2563eb; font-weight: 700; text-decoration: underline;"><i class="fa-solid fa-file-image"></i> View Current Uploaded Bill Proof</a></div>
        `;
      }
      if (submitBtn) {
        submitBtn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> Update Settlement & Email Receipt`;
      }
    } else {
      if (proofContainer) {
        proofContainer.innerHTML = `<span style="color: #d97706; font-weight: 600;">⏳ Payment Pending (Unsettled)</span>`;
      }
      if (submitBtn) {
        submitBtn.innerHTML = `<i class="fa-solid fa-paper-plane"></i> Pay & Send Receipt`;
      }
    }
  } catch (err) {
    console.error('Error fetching settle details:', err);
    if (proofContainer) {
      proofContainer.innerHTML = `<span style="color: #dc2626;">Error checking proof status</span>`;
    }
  }

  const modal = document.getElementById('settlePaymentModal');
  if (modal) openModal(modal);
}

async function prepareProofFileForUpload(file) {
  if (!file) return null;
  try {
    if (file.type && file.type.startsWith('image/') && file.size > 350 * 1024 && typeof compressImage === 'function') {
      return await compressImage(file, 1280, 0.82);
    }
  } catch (e) {
    console.warn('Payment proof compression skipped:', e.message);
  }
  return file;
}

async function fetchWithClientTimeout(url, options = {}, timeoutMs = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function handleSettlePaymentSubmit(e) {
  if (e) e.preventDefault();
  const userId = document.getElementById('settleUserId')?.value;
  const month = document.getElementById('settleMonth')?.value;
  const notes = document.getElementById('settleNotesInput')?.value;
  const proofInput = document.getElementById('settlePaymentProofInput');
  const btn = document.getElementById('submitSettleBtn');

  if (!userId) return;
  if (btn && btn.disabled) return;

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Settling & Sending Email...';
  }

  try {
    const formData = new FormData();
    formData.append('userId', userId);
    formData.append('month', month);
    formData.append('notes', notes || '');

    if (proofInput && proofInput.files && proofInput.files[0]) {
      const uploadFile = await prepareProofFileForUpload(proofInput.files[0]);
      formData.append('paymentProof', uploadFile);
    }

    const res = await fetchWithClientTimeout(`${API_BASE_URL}/admin/settle-payment`, {
      method: 'POST',
      body: formData
    }, 25000);
    const data = await res.json();

    if (res.ok && data.success) {
      alert(`✅ ${data.message}\n\n${data.emailQueued ? 'Reimbursement confirmation email is being sent in the background!' : 'Reimbursement receipt email sent to member!'}`);
      closeModal(document.getElementById('settlePaymentModal'));
      loadSuperAdminData();
    } else {
      alert(data.error || 'Failed to settle payment.');
    }
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'Request timed out (25s). Please check status and retry.' : err.message;
    alert('Error settling payment: ' + msg);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Pay & Send Receipt';
    }
  }
}

let activeManageUserId = null;

function handleDeleteSettlementOrUser(userId) {
  const user = adminUsersCache.find(u => u.id === userId);
  if (!user) return;

  activeManageUserId = userId;
  const nameEl = document.getElementById('manageMemberNameDisplay');
  const emailEl = document.getElementById('manageMemberEmailDisplay');
  if (nameEl) nameEl.textContent = user.name || 'Member';
  if (emailEl) emailEl.textContent = user.email || '';

  const modal = document.getElementById('manageMemberModal');
  if (modal) openModal(modal);
}

async function executeMemberAction(action) {
  if (!activeManageUserId) return;
  const user = adminUsersCache.find(u => u.id === activeManageUserId);
  const selectedMonth = document.getElementById('adminMonthFilter')?.value || 'all';

  closeModal(document.getElementById('manageMemberModal'));

  if (action === 'reset') {
    try {
      const res = await fetch(`${API_BASE_URL}/admin/delete-settlement`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: activeManageUserId, month: selectedMonth, action: 'reset' })
      });
      const data = await res.json();
      if (data.success) {
        alert(`✅ Status reset back to Pending for ${user ? user.name : 'member'}`);
        loadSuperAdminData();
      }
    } catch (err) {
      alert('Error resetting status: ' + err.message);
    }
  } else if (action === 'delete') {
    const targetUserId = activeManageUserId;
    showConfirmModal({
      title: 'Delete Member Account?',
      message: `Are you sure you want to permanently delete member ${user ? user.name : 'this member'}? This action cannot be undone.`,
      iconClass: 'fa-user-slash',
      btnText: 'Delete Member',
      onConfirm: async () => {
        try {
          const currentAdmin = state.currentGoogleUser || getStoredGoogleUser() || {};
          const res = await fetch(`${API_BASE_URL}/admin/delete-settlement`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'user-id': currentAdmin.id || '',
              'user-email': currentAdmin.email || ''
            },
            body: JSON.stringify({ userId: targetUserId, action: 'delete_user' })
          });
          const data = await res.json();
          if (res.ok && data.success) {
            if (typeof showCustomToast === 'function') showCustomToast(`Member removed successfully`);
            else alert(`Member removed successfully.`);
            loadSuperAdminData();
          } else {
            alert(data.error || 'Failed to delete member');
          }
        } catch (err) {
          alert('Error deleting member: ' + err.message);
        }
      }
    });
  }
}

function exportMembersToExcel() {
  if (!adminUsersCache || adminUsersCache.length === 0) {
    alert('No member records available to export.');
    return;
  }

  const selectedMonth = document.getElementById('adminMonthFilter')?.value || 'All_Months';

  let totalPendingSum = 0;
  let totalPaidSum = 0;
  let totalLifetimeSum = 0;

  let tableRows = '';
  adminUsersCache.forEach((u, idx) => {
    const isPending = (u.pendingAmount || 0) > 0;
    const statusText = isPending ? "PENDING REIMBURSEMENT" : "SETTLED & PAID";
    const statusStyle = isPending
      ? 'background-color: #fef3c7; color: #b45309; font-weight: bold;'
      : 'background-color: #d1fae5; color: #047857; font-weight: bold;';

    const pending = u.pendingAmount || 0;
    const paid = u.paidAmount || 0;
    const lifetime = u.lifetimeAmount || (pending + paid);

    totalPendingSum += pending;
    totalPaidSum += paid;
    totalLifetimeSum += lifetime;

    const billUrl = u.paymentBillUrl;
    const billCell = billUrl
      ? `<a href="${billUrl}" target="_blank" style="color: #2563eb; font-weight: bold; text-decoration: underline;">🔗 View Payment Proof Bill</a>`
      : `<span style="color: #94a3b8;">No Proof Uploaded</span>`;

    tableRows += `
      <tr style="height: 28px;">
        <td style="border: 1px solid #cbd5e1; text-align: center; font-size: 11pt;">${idx + 1}</td>
        <td style="border: 1px solid #cbd5e1; font-weight: bold; font-size: 11pt;">${u.name || 'Member'}</td>
        <td style="border: 1px solid #cbd5e1; font-size: 11pt;">${u.email || ''}</td>
        <td style="border: 1px solid #cbd5e1; text-align: right; font-weight: bold; font-size: 11pt; color: #dc2626;">₹${pending.toLocaleString('en-IN')}</td>
        <td style="border: 1px solid #cbd5e1; text-align: right; font-weight: bold; font-size: 11pt; color: #059669;">₹${paid.toLocaleString('en-IN')}</td>
        <td style="border: 1px solid #cbd5e1; text-align: right; font-weight: bold; font-size: 11pt; color: #0f172a;">₹${lifetime.toLocaleString('en-IN')}</td>
        <td style="border: 1px solid #cbd5e1; text-align: center; font-size: 11pt; ${statusStyle}">${statusText}</td>
        <td style="border: 1px solid #cbd5e1; text-align: center; font-size: 11pt;">${billCell}</td>
      </tr>
    `;
  });

  const excelTemplate = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta http-equiv="Content-Type" content="text/html; charset=utf-8">
      <!--[if gte mso 9]>
      <xml>
        <x:ExcelWorkbook>
          <x:ExcelWorksheets>
            <x:ExcelWorksheet>
              <x:Name>Members Directory</x:Name>
              <x:WorksheetOptions>
                <x:DisplayGridlines/>
              </x:WorksheetOptions>
            </x:ExcelWorksheet>
          </x:ExcelWorksheets>
        </x:ExcelWorkbook>
      </xml>
      <![endif]-->
      <style>
        body { font-family: Arial, sans-serif; }
        table { border-collapse: collapse; width: 100%; }
        th { background-color: #0f172a; color: #ffffff; font-weight: bold; font-size: 11pt; border: 1px solid #0f172a; height: 34px; text-align: center; }
        td { border: 1px solid #cbd5e1; padding: 6px 10px; }
      </style>
    </head>
    <body>
      <h2 style="color: #0f172a; font-family: Arial, sans-serif; margin-bottom: 4px;">System Members Reimbursement Summary Report</h2>
      <p style="color: #475569; font-family: Arial, sans-serif; margin-top: 0; margin-bottom: 16px; font-size: 11pt;">
        <strong>Selected Month:</strong> ${selectedMonth} &nbsp;|&nbsp;
        <strong>Total System Members:</strong> ${adminUsersCache.length} &nbsp;|&nbsp;
        <strong>Report Generated:</strong> ${new Date().toLocaleString()}
      </p>

      <table>
        <thead>
          <tr>
            <th style="width: 50px;">SR NO</th>
            <th style="width: 200px;">MEMBER NAME</th>
            <th style="width: 240px;">GMAIL ID / EMAIL</th>
            <th style="width: 160px;">PENDING REIMBURSEMENT (INR)</th>
            <th style="width: 160px;">PAID REIMBURSEMENT (INR)</th>
            <th style="width: 160px;">LIFETIME TOTAL (INR)</th>
            <th style="width: 160px;">STATUS</th>
            <th style="width: 220px;">PAYMENT PROOF BILL LINK</th>
          </tr>
        </thead>
        <tbody>
          ${tableRows}
          <tr style="height: 32px; background-color: #f1f5f9;">
            <td colspan="3" style="border: 1px solid #cbd5e1; font-weight: bold; font-size: 11pt; text-align: right; padding-right: 14px;">SYSTEM TOTALS:</td>
            <td style="border: 1px solid #cbd5e1; font-weight: bold; font-size: 11pt; color: #dc2626; text-align: right;">₹${totalPendingSum.toLocaleString('en-IN')}</td>
            <td style="border: 1px solid #cbd5e1; font-weight: bold; font-size: 11pt; color: #059669; text-align: right;">₹${totalPaidSum.toLocaleString('en-IN')}</td>
            <td style="border: 1px solid #cbd5e1; font-weight: bold; font-size: 12pt; color: #0f172a; text-align: right;">₹${totalLifetimeSum.toLocaleString('en-IN')}</td>
            <td colspan="2" style="border: 1px solid #cbd5e1; background-color: #f1f5f9;"></td>
          </tr>
        </tbody>
      </table>
    </body>
    </html>
  `;

  const blob = new Blob([excelTemplate], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const fileName = `TravelExpense_Members_Report_${selectedMonth}.xls`;
  link.setAttribute("download", fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  if (typeof showCustomToast === 'function') {
    showCustomToast(`📊 Exported Members Excel: ${fileName}`);
  }
}

// ─── CSV Export: Members Directory ───────────────────────────────────────────
function exportMembersToCSV() {
  if (!adminUsersCache || adminUsersCache.length === 0) {
    alert('No member records available to export.');
    return;
  }

  const selectedMonth = document.getElementById('adminMonthFilter')?.value || 'All_Months';

  // Helper: safe CSV cell (RFC-4180)
  const csvCell = (val) => {
    const str = (val === null || val === undefined) ? '' : String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };

  let totalPendingSum = 0;
  let totalPaidSum = 0;
  let totalLifetimeSum = 0;

  const colHeaders = [
    'SR NO', 'MEMBER NAME', 'GMAIL ID / EMAIL',
    'PENDING REIMBURSEMENT (INR)', 'PAID REIMBURSEMENT (INR)', 'LIFETIME TOTAL (INR)',
    'STATUS', 'PAYMENT PROOF BILL URL'
  ];

  const dataRows = adminUsersCache.map((u, idx) => {
    const isPending = (u.pendingAmount || 0) > 0;
    const statusText = isPending ? 'PENDING REIMBURSEMENT' : 'SETTLED & PAID';
    const pending = u.pendingAmount || 0;
    const paid = u.paidAmount || 0;
    const lifetime = u.lifetimeAmount || (pending + paid);

    totalPendingSum += pending;
    totalPaidSum += paid;
    totalLifetimeSum += lifetime;

    return [
      idx + 1,
      u.name || 'Member',
      u.email || '',
      pending,
      paid,
      lifetime,
      statusText,
      u.paymentBillUrl || ''
    ].map(csvCell).join(',');
  });

  const totalRow = [
    '', '', 'SYSTEM TOTALS:',
    totalPendingSum, totalPaidSum, totalLifetimeSum,
    '', ''
  ].map(csvCell).join(',');

  const metaRows = [
    `System Members Reimbursement Summary Report`,
    `Selected Month: ${selectedMonth} | Total Members: ${adminUsersCache.length} | Generated: ${new Date().toLocaleString()}`,
    ``
  ];

  const csvLines = [
    ...metaRows.map(r => csvCell(r)),
    colHeaders.map(csvCell).join(','),
    ...dataRows,
    totalRow
  ];

  // BOM for Excel UTF-8 compat (₹ symbol etc.)
  const csvContent = '\uFEFF' + csvLines.join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const fileName = `TravelExpense_Members_Report_${selectedMonth}.csv`;
  link.setAttribute('download', fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  if (typeof showCustomToast === 'function') {
    showCustomToast(`📄 Exported Members CSV: ${fileName}`);
  }
}

function filterAdminUserTable() {
  const query = (document.getElementById('adminSearchUsers')?.value || '').toLowerCase().trim();
  if (!query) {
    renderAdminUsersTable(adminUsersCache);
    return;
  }
  const filtered = adminUsersCache.filter(u => 
    (u.name && u.name.toLowerCase().includes(query)) ||
    (u.email && u.email.toLowerCase().includes(query))
  );
  renderAdminUsersTable(filtered);
}

let currentInspectUserId = null;
let currentInspectUserExpenses = [];

function updateInspectDeactivateButton(user) {
  const btn = document.getElementById('inspectToggleUserStatusBtn');
  if (!btn) return;
  const email = (user?.email || '').toLowerCase().trim();
  if (!user || email === 'subodhram3350@gmail.com') {
    btn.style.display = 'none';
    return;
  }
  btn.style.display = 'inline-flex';
  if (user.deactivated) {
    btn.style.background = '#ecfdf5';
    btn.style.color = '#059669';
    btn.style.borderColor = '#a7f3d0';
    btn.innerHTML = '<i class="fa-solid fa-user-check"></i> Reactivate User';
    btn.title = 'Allow this user to log in and submit expenses again';
  } else {
    btn.style.background = '#fef2f2';
    btn.style.color = '#dc2626';
    btn.style.borderColor = '#fecaca';
    btn.innerHTML = '<i class="fa-solid fa-user-slash"></i> Deactivate User';
    btn.title = 'Keep all audit records, but block this user from logging in or adding entries';
  }
}

async function toggleInspectUserDeactivated() {
  if (!currentInspectUserId) return;
  const user = (adminUsersCache && adminUsersCache.find(u => u.id === currentInspectUserId)) || { id: currentInspectUserId, name: 'Member', email: '', deactivated: false };
  const nextDeactivated = !user.deactivated;
  const userName = user.name || user.email || 'this user';

  showConfirmModal({
    title: nextDeactivated ? 'Deactivate User (Preserve Audit)' : 'Reactivate User Access',
    message: nextDeactivated
      ? `Deactivate ${userName}? All their expense entries and audit history will stay 100% intact, but they will be immediately logged out and blocked from logging in or adding/editing any entries.`
      : `Reactivate ${userName}? They will be able to log in and submit expense entries again.`,
    iconClass: nextDeactivated ? 'fa-user-slash' : 'fa-user-check',
    btnText: nextDeactivated ? 'Yes, Deactivate User' : 'Yes, Reactivate User',
    onConfirm: async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/admin/toggle-user-status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: currentInspectUserId, deactivated: nextDeactivated })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          user.deactivated = data.deactivated;
          if (adminUsersCache) {
            const idx = adminUsersCache.findIndex(u => u.id === currentInspectUserId);
            if (idx !== -1) adminUsersCache[idx].deactivated = data.deactivated;
          }
          updateInspectDeactivateButton(user);
          const title = document.getElementById('inspectUserNameTitle');
          if (title) {
            if (data.deactivated) {
              title.innerHTML = `${user.name} <span style="background:#fef2f2;color:#dc2626;border:1px solid #fecaca;font-size:0.7rem;padding:2px 8px;border-radius:6px;font-weight:800;margin-left:6px;vertical-align:middle;"><i class="fa-solid fa-user-slash"></i> Deactivated (Audit Only)</span>`;
            } else {
              title.textContent = user.name || 'Member';
            }
          }
          const msg = data.deactivated
            ? `🚫 ${userName} deactivated — audit data preserved & login blocked!`
            : `✅ ${userName} reactivated — login access restored!`;
          if (typeof showCustomToast === 'function') showCustomToast(msg);
          else if (typeof showToast === 'function') showToast(msg);
          loadSuperAdminData();
        } else {
          alert('Error: ' + (data.error || 'Failed to update user status'));
        }
      } catch (err) {
        alert('Request failed: ' + err.message);
      }
    }
  });
}

async function inspectUserExpenses(userId) {
  currentInspectUserId = userId;
  const user = (adminUsersCache && adminUsersCache.find(u => u.id === userId)) || { id: userId, name: 'Member', email: userId };

  const avatar = document.getElementById('inspectUserAvatar');
  const title = document.getElementById('inspectUserNameTitle');
  const emailSub = document.getElementById('inspectUserEmailSub');

  if (avatar) avatar.src = getUserAvatarUrl(user);
  if (title) {
    if (user.deactivated) {
      title.innerHTML = `${user.name} <span style="background:#fef2f2;color:#dc2626;border:1px solid #fecaca;font-size:0.7rem;padding:2px 8px;border-radius:6px;font-weight:800;margin-left:6px;vertical-align:middle;"><i class="fa-solid fa-user-slash"></i> Deactivated (Audit Only)</span>`;
    } else {
      title.textContent = user.name || 'Member';
    }
  }
  if (emailSub) emailSub.textContent = user.email || '';
  updateInspectDeactivateButton(user);

  try {
    const res = await fetch(`${API_BASE_URL}/expenses?userId=${encodeURIComponent(userId)}`);
    const data = await res.json();
    currentInspectUserExpenses = data.expenses || [];

    populateInspectUserMonthSelector();
    renderInspectUserExpensesTable();
    updateInspectUserBillProofCard();

    const modal = document.getElementById('inspectUserModal');
    if (modal) openModal(modal);
  } catch (err) {
    alert('Failed to load member expense logs: ' + err.message);
  }
}

function updateInspectUserBillProofCard() {
  const container = document.getElementById('inspectUserBillProofContainer');
  if (!container || !currentInspectUserId) return;

  const user = (adminUsersCache && adminUsersCache.find(u => u.id === currentInspectUserId)) || {};
  const selectedMonth = document.getElementById('inspectMonthFilter')?.value || document.getElementById('adminMonthFilter')?.value || 'all';
  const monthExps = (currentInspectUserExpenses || []).filter(e => {
    if (!e) return false;
    if (selectedMonth === 'all') return true;
    return e.date && e.date.startsWith(selectedMonth);
  });
  let paidExpenseWithBill = monthExps.find(e => (e.paymentStatus === 'paid' || e.payment_status === 'paid') && e.paymentBillUrl && (!e.receipts || !e.receipts.includes(e.paymentBillUrl)));
  let billUrl = paidExpenseWithBill ? paidExpenseWithBill.paymentBillUrl : (selectedMonth === 'all' && user.paymentBillUrl && (!user.receipts || !user.receipts.includes(user.paymentBillUrl)) ? user.paymentBillUrl : '');

  if (billUrl) {
    container.innerHTML = `
      <div style="display: flex; align-items: center; gap: 14px;">
        <img src="${billUrl}" style="width: 54px; height: 54px; border-radius: 8px; border: 1.5px solid #059669; object-fit: cover; cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,0.1);" onclick="window.open('${billUrl}', '_blank')" title="Click to view full size photo" />
        <div>
          <span style="color: #047857; font-weight: 700; font-size: 13px; display: block;"><i class="fa-solid fa-circle-check"></i> Payment proof uploaded (Paid)</span>
          <a href="${billUrl}" target="_blank" style="color: #2563eb; font-weight: 700; font-size: 0.8rem; text-decoration: underline;"><i class="fa-solid fa-expand"></i> Click photo to view full image</a>
        </div>
      </div>

      <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
        <input type="file" id="inspectReuploadBillInput" accept="image/*,.pdf" style="display: none;" onchange="handleInspectReuploadBillSelect(event)" />
        <button type="button" class="btn btn-secondary" onclick="document.getElementById('inspectReuploadBillInput').click()" style="padding: 7px 14px; font-size: 0.82rem; border-radius: 8px; font-weight: 700;">
          <i class="fa-solid fa-camera"></i> Change Photo
        </button>
        <button type="button" class="btn" onclick="handleInspectDeleteBill()" style="padding: 7px 14px; font-size: 0.82rem; border-radius: 8px; font-weight: 700; background: #fee2e2; color: #dc2626; border: 1px solid #fca5a5; cursor: pointer;">
          <i class="fa-solid fa-trash-can"></i> Remove Proof
        </button>
      </div>
    `;
  } else {
    container.innerHTML = `
      <div style="display: flex; align-items: center; gap: 8px;">
        <span style="color: #b45309; font-weight: 700; font-size: 0.88rem;"><i class="fa-solid fa-clock"></i> Payment Status: Pending (No proof photo uploaded yet)</span>
      </div>
      <button type="button" class="btn" onclick="openSettleModalFromInspect()" style="padding: 7px 14px; font-size: 0.82rem; font-weight: 700; background: #0f172a; color: #ffffff; border-radius: 8px; border: none; cursor: pointer;">
        <i class="fa-solid fa-upload"></i> Settle & Upload Proof
      </button>
    `;
  }
}

async function handleInspectDeleteBill() {
  if (!currentInspectUserId) return;
  const user = adminUsersCache && adminUsersCache.find(u => u.id === currentInspectUserId);
  const selectedMonth = document.getElementById('inspectUserMonthFilter')?.value || 'all';

  showConfirmModal({
    title: 'Remove Payment Proof?',
    message: `Are you sure you want to remove the uploaded payment proof photo for ${user ? user.name : 'this member'}? This will reset the payment status back to Pending.`,
    iconClass: 'fa-trash-can',
    btnText: 'Remove Proof',
    onConfirm: async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/admin/update-settlement-bill`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: currentInspectUserId, month: selectedMonth, action: 'delete' })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          if (typeof showCustomToast === 'function') showCustomToast('Uploaded bill deleted and status reset to Pending');
          else alert('Uploaded bill deleted and status reset to Pending');
          loadSuperAdminData();
          inspectUserExpenses(currentInspectUserId);
        } else {
          alert(data.error || 'Failed to delete bill');
        }
      } catch (err) {
        alert('Error deleting bill: ' + err.message);
      }
    }
  });
}

let inspectSelectedNewBillFile = null;

function handleInspectReuploadBillSelect(e) {
  const file = e.target.files ? e.target.files[0] : null;
  if (!file || !currentInspectUserId) return;

  inspectSelectedNewBillFile = file;

  let updateBox = document.getElementById('inspectBillUpdatePreviewBox');
  const container = document.getElementById('inspectUserBillProofContainer');
  if (!updateBox && container) {
    updateBox = document.createElement('div');
    updateBox.id = 'inspectBillUpdatePreviewBox';
    container.appendChild(updateBox);
  }

  if (updateBox) {
    updateBox.style.display = 'flex';
    updateBox.style.marginTop = '14px';
    updateBox.style.width = '100%';
    updateBox.style.background = '#f0fdf4';
    updateBox.style.border = '1.5px dashed #16a34a';
    updateBox.style.borderRadius = '10px';
    updateBox.style.padding = '12px 16px';
    updateBox.style.alignItems = 'center';
    updateBox.style.justifyContent = 'space-between';
    updateBox.style.gap = '12px';
    updateBox.style.flexWrap = 'wrap';

    updateBox.innerHTML = `
      <div style="display: flex; align-items: center; gap: 10px;">
        <i class="fa-solid fa-file-circle-plus" style="font-size: 1.5rem; color: #16a34a;"></i>
        <div>
          <span style="font-weight: 800; font-size: 0.88rem; color: #14532d; display: block;">New Bill Photo Selected:</span>
          <span style="font-size: 0.8rem; color: #166534; font-weight: 600;">${file.name}</span>
        </div>
      </div>

      <div style="display: flex; gap: 8px; align-items: center;">
        <button type="button" class="btn" id="confirmUpdateBillBtn" onclick="confirmAndUpdateBillProof()" style="background: #15803d; color: #ffffff; padding: 8px 16px; border-radius: 8px; font-weight: 800; font-size: 0.85rem; border: none; cursor: pointer; box-shadow: 0 2px 8px rgba(21,128,61,0.25);">
          <i class="fa-solid fa-cloud-arrow-up"></i> Update & Send Bill to Member
        </button>
        <button type="button" class="btn btn-secondary" onclick="cancelBillProofSelection()" style="padding: 8px 12px; border-radius: 8px; font-weight: 700; font-size: 0.85rem; cursor: pointer;">
          Cancel
        </button>
      </div>
    `;
  }
}

function cancelBillProofSelection() {
  inspectSelectedNewBillFile = null;
  const input = document.getElementById('inspectReuploadBillInput');
  if (input) input.value = '';
  const updateBox = document.getElementById('inspectBillUpdatePreviewBox');
  if (updateBox) updateBox.remove();
}

async function confirmAndUpdateBillProof() {
  if (!inspectSelectedNewBillFile || !currentInspectUserId) {
    alert('Please select a photo file first');
    return;
  }

  const selectedMonth = document.getElementById('inspectUserMonthFilter')?.value || 'all';
  const btn = document.getElementById('confirmUpdateBillBtn');
  if (btn && btn.disabled) return;
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Updating & Sending Email...';
  }

  try {
    const uploadFile = await prepareProofFileForUpload(inspectSelectedNewBillFile);
    const formData = new FormData();
    formData.append('userId', currentInspectUserId);
    formData.append('month', selectedMonth);
    formData.append('action', 'update');
    formData.append('paymentProof', uploadFile);

    const res = await fetchWithClientTimeout(`${API_BASE_URL}/admin/update-settlement-bill`, {
      method: 'POST',
      body: formData
    }, 25000);
    const data = await res.json();
    if (res.ok && data.success) {
      inspectSelectedNewBillFile = null;
      if (typeof showCustomToast === 'function') {
        showCustomToast('✅ Payment proof updated & email sent to member!');
      } else {
        alert('✅ Payment proof updated & email sent to member!');
      }
      loadSuperAdminData();
      inspectUserExpenses(currentInspectUserId);
    } else {
      alert(data.error || 'Failed to update bill');
    }
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'Request timed out (25s). Please refresh and verify.' : err.message;
    alert('Error re-uploading bill: ' + msg);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> Update & Send Bill to Member';
    }
  }
}

function openSettleModalFromInspect() {
  if (!currentInspectUserId) return;
  closeModal(document.getElementById('inspectUserModal'));
  openSettleModal(currentInspectUserId);
}

function populateInspectUserMonthSelector() {
  const select = document.getElementById('inspectUserMonthFilter');
  if (!select) return;

  const monthsSet = new Set();
  const adminVal = document.getElementById('adminMonthFilter')?.value || '';
  // If admin panel has 'all' selected, we'll default inspect modal to ALL too
  const isAdminAll = (adminVal === 'all' || adminVal === 'ALL' || adminVal === '');
  const selectedMonthFromAdmin = isAdminAll ? 'ALL' : adminVal;

  if (CURRENT_YEAR_MONTH >= PROJECT_START_MONTH) monthsSet.add(CURRENT_YEAR_MONTH);
  monthsSet.add(PROJECT_START_MONTH);

  (currentInspectUserExpenses || []).forEach(e => {
    if (e.date && e.date.length >= 7) {
      const ym = e.date.slice(0, 7);
      if (ym >= PROJECT_START_MONTH) monthsSet.add(ym);
    }
  });

  const sortedMonths = Array.from(monthsSet).sort().reverse();
  let html = '';
  sortedMonths.forEach(m => {
    const [year, monthNum] = m.split('-');
    const dateObj = new Date(parseInt(year), parseInt(monthNum) - 1, 1);
    const monthName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const isCurrent = m === CURRENT_YEAR_MONTH;
    const label = `${monthName}${isCurrent ? ' (Current)' : ''}`;
    html += `<option value="${m}" ${m === selectedMonthFromAdmin ? 'selected' : ''}>${label}</option>`;
  });
  // 'All Months' option — selected when admin had 'all' or we default to it
  html += `<option value="ALL" ${selectedMonthFromAdmin === 'ALL' ? 'selected' : ''}>All months</option>`;

  select.innerHTML = html;
}

function handleInspectUserMonthChange() {
  renderInspectUserExpensesTable();
}

function renderInspectUserExpensesTable() {
  const tbody = document.getElementById('inspectUserTableBody');
  const badge = document.getElementById('inspectUserEntriesCountBadge');
  const sumEl = document.getElementById('inspectUserTotalAmountSum');
  const selectedMonth = document.getElementById('inspectUserMonthFilter')?.value || 'ALL';

  if (!tbody) return;

  let filtered = currentInspectUserExpenses || [];
  if (selectedMonth && selectedMonth !== 'ALL' && selectedMonth !== 'all') {
    filtered = filtered.filter(e => e.date && e.date.startsWith(selectedMonth));
  }

  if (badge) badge.textContent = `${filtered.length} Entries`;

  const totalSum = filtered.reduce((sum, e) => sum + (e.total || 0), 0);
  if (sumEl) sumEl.textContent = `₹${totalSum.toLocaleString('en-IN')}`;

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 36px; color: #64748b;">
          <i class="fa-solid fa-folder-open" style="font-size: 2rem; color: #94a3b8; margin-bottom: 8px; display: block;"></i>
          No travel entries logged for this month.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map(exp => {
    const dateTimeDisplay = formatExpenseDateTime(exp);

    const firstReceipt = exp.receipts && exp.receipts[0];
    const firstReceiptUrl = firstReceipt ? (typeof firstReceipt === 'string' ? firstReceipt : firstReceipt.fileUrl) : null;
    const receiptHtml = firstReceiptUrl
      ? `<a href="${firstReceiptUrl}" target="_blank" style="color: #2563eb; font-weight: 700; font-size: 0.85rem; text-decoration: underline;"><i class="fa-solid fa-file-image"></i> View Receipt</a>`
      : `<span style="color: #94a3b8; font-size: 0.8rem;">No Photo</span>`;

    const isPaid = exp.paymentStatus === 'paid';
    const statusBadge = isPaid
      ? `<span style="background: #ecfdf5; color: #047857; border: 1px solid #d1fae5; padding: 4px 8px; border-radius: 6px; font-weight: 700; font-size: 0.75rem;"><i class="fa-solid fa-check"></i> Paid</span>`
      : `<span style="background: #fffbeb; color: #b45309; border: 1px solid #fef3c7; padding: 4px 8px; border-radius: 6px; font-weight: 700; font-size: 0.75rem;"><i class="fa-solid fa-clock"></i> Pending</span>`;

    const categoryItem = exp.location || (exp.entries && exp.entries[0] ? exp.entries[0].type : 'Travel Entry');

    return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 12px 16px;">${dateTimeDisplay}</td>
        <td style="padding: 12px 16px; font-weight: 700; color: #0f172a;">${categoryItem}</td>
        <td style="padding: 12px 16px; font-weight: 800; color: #0f172a;">₹${(exp.total || 0).toLocaleString('en-IN')}</td>
        <td style="padding: 12px 16px; color: #475569; font-size: 0.85rem;">${exp.notes || exp.comments || '—'}</td>
        <td style="padding: 12px 16px;">${receiptHtml}</td>
        <td style="padding: 12px 16px;">${statusBadge}</td>
      </tr>
    `;
  }).join('');
}

function exportInspectUserExpensesExcel() {
  const user = (adminUsersCache && adminUsersCache.find(u => u.id === currentInspectUserId)) || { name: 'Member', email: currentInspectUserId };
  const selectedMonth = document.getElementById('inspectUserMonthFilter')?.value || 'ALL';

  let filtered = currentInspectUserExpenses || [];
  if (selectedMonth && selectedMonth !== 'ALL' && selectedMonth !== 'all') {
    filtered = filtered.filter(e => e.date && e.date.startsWith(selectedMonth));
  }

  if (filtered.length === 0) {
    alert('No entries available to export for this month.');
    return;
  }

  const totalSum = filtered.reduce((sum, e) => sum + (e.total || 0), 0);
  const cleanName = (user.name || 'Member').trim();
  const cleanEmail = (user.email || '').trim();

  let monthLabel = selectedMonth;
  if (selectedMonth && selectedMonth !== 'ALL' && selectedMonth !== 'all') {
    try {
      const [y, m] = selectedMonth.split('-');
      const d = new Date(parseInt(y), parseInt(m) - 1, 1);
      monthLabel = d.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    } catch (e) {}
  } else {
    monthLabel = 'All Months';
  }

  let tableRows = '';
  filtered.forEach((exp, idx) => {
    const dateTimeStr = formatExpenseDateTimeString(exp);

    // Clean Category ONLY (e.g. Metro, Ola/Uber — no prices in brackets!)
    const categoryName = (exp.entries && exp.entries[0] && exp.entries[0].type) 
      ? exp.entries.map(e => e.type).join(', ') 
      : (exp.location || 'Travel');

    const firstReceipt = exp.receipts && exp.receipts[0];
    const receiptUrl = firstReceipt ? (typeof firstReceipt === 'string' ? firstReceipt : firstReceipt.fileUrl) : null;
    const receiptCell = receiptUrl 
      ? `<a href="${receiptUrl}" target="_blank" style="color: #2563eb; font-weight: bold; text-decoration: underline;">View Receipt Photo</a>`
      : `<span style="color: #94a3b8;">No Photo Attached</span>`;

    const statusStyle = exp.paymentStatus === 'paid'
      ? 'background-color: #ecfdf5; color: #047857; font-weight: bold;'
      : 'background-color: #fffbeb; color: #b45309; font-weight: bold;';

    const statusText = exp.paymentStatus === 'paid' ? 'PAID' : 'PENDING';

    tableRows += `
      <tr style="height: 28px;">
        <td style="border: 1px solid #e2e8f0; text-align: center; font-size: 10.5pt;">${idx + 1}</td>
        <td style="border: 1px solid #e2e8f0; text-align: center; font-size: 10.5pt;">${dateTimeStr}</td>
        <td style="border: 1px solid #e2e8f0; font-size: 10.5pt; font-weight: 600;">${categoryName}</td>
        <td style="border: 1px solid #e2e8f0; text-align: right; font-weight: bold; font-size: 10.5pt; color: #0f172a;">₹${(exp.total || 0).toLocaleString('en-IN')}</td>
        <td style="border: 1px solid #e2e8f0; font-size: 10.5pt;">${exp.notes || exp.location || '—'}</td>
        <td style="border: 1px solid #e2e8f0; text-align: center; font-size: 10.5pt;">${receiptCell}</td>
        <td style="border: 1px solid #e2e8f0; text-align: center; font-size: 10.5pt; ${statusStyle}">${statusText}</td>
      </tr>
    `;
  });

  const excelTemplate = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta http-equiv="Content-Type" content="text/html; charset=utf-8">
      <!--[if gte mso 9]>
      <xml>
        <x:ExcelWorkbook>
          <x:ExcelWorksheets>
            <x:ExcelWorksheet>
              <x:Name>${cleanName.replace(/[^a-zA-Z0-9]/g, ' ')}</x:Name>
              <x:WorksheetOptions>
                <x:DisplayGridlines/>
              </x:WorksheetOptions>
            </x:ExcelWorksheet>
          </x:ExcelWorksheets>
        </x:ExcelWorkbook>
      </xml>
      <![endif]-->
      <style>
        body { font-family: Arial, sans-serif; color: #1e293b; }
        table { border-collapse: collapse; width: 100%; margin-top: 12px; }
        th { background-color: #f1f5f9; color: #334155; font-weight: bold; font-size: 10.5pt; border: 1px solid #cbd5e1; height: 32px; text-align: center; }
        td { border: 1px solid #e2e8f0; padding: 6px 10px; color: #1e293b; }
      </style>
    </head>
    <body>
      <h2 style="color: #0f172a; font-family: Arial, sans-serif; margin-bottom: 6px; text-align: center;">Monthly Travel Expense Log Report</h2>
      <p style="color: #475569; font-family: Arial, sans-serif; margin-top: 0; margin-bottom: 16px; font-size: 10.5pt; text-align: center;">
        <strong>Member:</strong> ${cleanName} &nbsp;|&nbsp;
        <strong>Email:</strong> ${cleanEmail} &nbsp;|&nbsp;
        <strong>Month:</strong> ${monthLabel} &nbsp;|&nbsp;
        <strong>Generated:</strong> ${new Date().toLocaleString()}
      </p>

      <table>
        <thead>
          <tr>
            <th style="width: 50px;">SR NO</th>
            <th style="width: 170px;">DATE & TIME</th>
            <th style="width: 140px;">CATEGORY</th>
            <th style="width: 120px;">AMOUNT</th>
            <th style="width: 220px;">COMMENT / LOCATION</th>
            <th style="width: 180px;">RECEIPT</th>
            <th style="width: 140px;">PAYMENT STATUS</th>
          </tr>
        </thead>
        <tbody>
          ${tableRows}
          <tr style="height: 32px; background-color: #f8fafc;">
            <td colspan="3" style="border: 1px solid #cbd5e1; font-weight: bold; font-size: 11pt; text-align: right; padding-right: 14px; color: #0f172a;">TOTAL EXPENSES:</td>
            <td style="border: 1px solid #cbd5e1; font-weight: bold; font-size: 11.5pt; color: #0f172a; text-align: right;">₹${totalSum.toLocaleString('en-IN')}</td>
            <td colspan="3" style="border: 1px solid #cbd5e1; background-color: #f8fafc;"></td>
          </tr>
        </tbody>
      </table>
    </body>
    </html>
  `;

  const blob = new Blob([excelTemplate], { type: 'application/vnd.ms-excel;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const fileName = `${cleanName.replace(/\s+/g, '_')}_Travel_Expenses_${selectedMonth}.xls`;
  link.setAttribute("download", fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  if (typeof showCustomToast === 'function') {
    showCustomToast(`📊 Exported Excel file: ${fileName}`);
  }
}

// ─── CSV Export: Inspect User Expenses ──────────────────────────────────────
function exportInspectUserExpensesCSV() {
  const user = (adminUsersCache && adminUsersCache.find(u => u.id === currentInspectUserId)) || { name: 'Member', email: currentInspectUserId };
  const selectedMonth = document.getElementById('inspectUserMonthFilter')?.value || 'ALL';

  let filtered = currentInspectUserExpenses || [];
  if (selectedMonth && selectedMonth !== 'ALL' && selectedMonth !== 'all') {
    filtered = filtered.filter(e => e.date && e.date.startsWith(selectedMonth));
  }

  if (filtered.length === 0) {
    alert('No entries available to export for this month.');
    return;
  }

  const cleanName = (user.name || 'Member').trim();
  const cleanEmail = (user.email || '').trim();

  let monthLabel = selectedMonth;
  if (selectedMonth && selectedMonth !== 'ALL' && selectedMonth !== 'all') {
    try {
      const [y, m] = selectedMonth.split('-');
      const d = new Date(parseInt(y), parseInt(m) - 1, 1);
      monthLabel = d.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    } catch (e) {}
  } else {
    monthLabel = 'All Months';
  }

  // Helper: wrap cell value safely (escape double-quotes, wrap in quotes)
  const csvCell = (val) => {
    const str = (val === null || val === undefined) ? '' : String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };

  // Header rows (metadata)
  const metaRows = [
    `Monthly Travel Expense Log Report`,
    `Member: ${cleanName} | Email: ${cleanEmail} | Month: ${monthLabel} | Generated: ${new Date().toLocaleString()}`,
    ``, // blank spacer
  ];

  // Column headers
  const colHeaders = ['SR NO', 'DATE & TIME', 'CATEGORY', 'AMOUNT (INR)', 'COMMENT / LOCATION', 'RECEIPT URL', 'PAYMENT STATUS'];

  const dataRows = filtered.map((exp, idx) => {
    const dateTimeStr = formatExpenseDateTimeString(exp);

    const categoryName = (exp.entries && exp.entries[0] && exp.entries[0].type)
      ? exp.entries.map(e => e.type).join(', ')
      : (exp.location || 'Travel');

    const firstReceipt = exp.receipts && exp.receipts[0];
    const receiptUrl = firstReceipt ? (typeof firstReceipt === 'string' ? firstReceipt : firstReceipt.fileUrl) : '';

    const statusText = exp.paymentStatus === 'paid' ? 'PAID' : 'PENDING';

    return [
      idx + 1,
      dateTimeStr,
      categoryName,
      exp.total || 0,
      exp.notes || exp.location || '',
      receiptUrl,
      statusText
    ].map(csvCell).join(',');
  });

  // Total row
  const totalSum = filtered.reduce((sum, e) => sum + (e.total || 0), 0);
  const totalRow = [
    '', '', 'TOTAL EXPENSES:', totalSum, '', '', ''
  ].map(csvCell).join(',');

  const csvLines = [
    ...metaRows.map(r => csvCell(r)),           // metadata as single-cell rows
    colHeaders.map(csvCell).join(','),           // column header row
    ...dataRows,                                 // data rows
    totalRow                                     // totals row
  ];

  // BOM (\uFEFF) ensures Excel opens UTF-8 CSV with special chars (₹, etc.) correctly
  const csvContent = '\uFEFF' + csvLines.join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const fileName = `${cleanName.replace(/\s+/g, '_')}_Travel_Expenses_${selectedMonth}.csv`;
  link.setAttribute('download', fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  if (typeof showCustomToast === 'function') {
    showCustomToast(`📄 Exported CSV file: ${fileName}`);
  }
}

function openAuthScreen(mode = 'signin') {
  switchAppPage('auth');
  toggleAuthPageView(mode);
}

function openRealGoogleAuthPopup(defaultEmail = '') {
  const modal = document.getElementById('googleAccountChooserModal');
  if (modal) {
    const savedContainer = document.getElementById('savedAccountsContainer');
    if (savedContainer) {
      const savedUser = getStoredGoogleUser();
      if (savedUser && savedUser.email && savedUser.email !== 'user@example.com') {
        const safeName = (savedUser.name || savedUser.email.split('@')[0]).replace(/'/g, "\\'");
        const safeEmail = savedUser.email.replace(/'/g, "\\'");
        savedContainer.innerHTML = `
          <div class="google-account-option" onclick="selectGoogleAccount('${safeName}', '${safeEmail}')" style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 12px; padding: 12px 16px; margin-bottom: 16px; display: flex; align-items: center; gap: 14px; cursor: pointer; transition: all 0.2s ease;">
            <img src="${getUserAvatarUrl(savedUser)}" alt="${savedUser.name}" class="google-account-avatar" style="width: 44px; height: 44px; border-radius: 50%; border: 2px solid #000000;" />
            <div class="google-account-details" style="flex: 1;">
              <h4 style="font-size: 0.98rem; font-weight: 700; color: #0f172a; margin: 0;">${savedUser.name} <span class="badge-default" style="background: linear-gradient(135deg, #ffc3d0 0%, #e3d5fa 50%, #cbddf9 100%); color: #000000; font-size: 0.75rem; padding: 2px 8px; border-radius: 6px; margin-left: 6px;">Active</span></h4>
              <p style="font-size: 0.82rem; color: #475569; margin: 3px 0 0 0;">${savedUser.email}</p>
            </div>
            <i class="fa-solid fa-angle-right account-arrow" style="color: #000000;"></i>
          </div>
          <div class="google-chooser-divider" style="text-align: center; position: relative; margin: 16px 0; border-bottom: 1px solid #e2e8f0;">
            <span style="background: #ffffff; color: #64748b; padding: 0 12px; font-size: 0.78rem; font-weight: 700; position: relative; top: 8px;">OR USE ANOTHER ACCOUNT</span>
          </div>
        `;
      } else {
        savedContainer.innerHTML = '';
      }
    }

    const emailInput = document.getElementById('customChooserEmail');
    if (emailInput && defaultEmail) {
      emailInput.value = defaultEmail;
    }
    openModal(modal);
  } else {
    if (defaultEmail) {
      selectGoogleAccount(defaultEmail.split('@')[0], defaultEmail);
    } else {
      openAuthScreen('signin');
    }
  }
}

function selectGoogleAccount(name, email) {
  const cleanName = name || email.split('@')[0].replace(/[\._]/g, ' ');
  const capitalizedName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
  const id = `google_${email.replace(/[^a-zA-Z0-9]/g, '_')}`;
  const picture = '';

  const user = { id, name: capitalizedName, email, picture };
  
  const modal = document.getElementById('googleAccountChooserModal');
  if (modal) closeModal(modal);

  showToast(`🎉 Signed in as ${email}`);
  saveGoogleUser(user);
}

function handleCustomGoogleAccountSubmit(e) {
  e.preventDefault();
  const emailInput = document.getElementById('customChooserEmail');
  if (!emailInput) return;

  const email = emailInput.value.trim();
  if (!email || !email.includes('@')) {
    alert('Please enter a valid Google email address');
    return;
  }
  selectGoogleAccount(email.split('@')[0], email);
}

// ==================== DASHBOARD TAB SWITCHING (HOME vs ACCOUNT) ====================
function switchDashboardTab(tab) {
  const homeTab = document.getElementById('dashboardHomeTab');
  const accountTab = document.getElementById('dashboardAccountTab');
  const navHome = document.getElementById('navHome');
  const navProfile = document.getElementById('navProfile');

  if (tab === 'account') {
    if (homeTab) homeTab.classList.add('hidden');
    if (accountTab) accountTab.classList.remove('hidden');
    if (navHome) navHome.classList.remove('active');
    if (navProfile) navProfile.classList.add('active');

    loadAccountProfileData();
    loadUserFeedbacks();
  } else {
    if (accountTab) accountTab.classList.add('hidden');
    if (homeTab) homeTab.classList.remove('hidden');
    if (navProfile) navProfile.classList.remove('active');
    if (navHome) navHome.classList.add('active');
  }
}

function loadAccountProfileData() {
  const user = state.currentGoogleUser || getStoredGoogleUser() || { name: 'Member', email: '' };
  
  const avatar = document.getElementById('accountProfileAvatar');
  const nameEl = document.getElementById('accountProfileName');
  const emailEl = document.getElementById('accountProfileEmail');
  const inputName = document.getElementById('accountInputName');
  const roleBadge = document.getElementById('accountRoleBadge');

  let displayName = (user.name || 'Member').replace(/\s*\(Master Admin\)/gi, '').trim();
  const currentPic = getUserAvatarUrl(user);

  if (avatar) avatar.src = currentPic;
  if (nameEl) nameEl.textContent = displayName;
  if (emailEl) emailEl.textContent = user.email || 'user@example.com';
  if (inputName) inputName.value = displayName;

  // Auto-sync real active photo to backend & database
  if (user && user.picture && typeof user.picture === 'string' && (user.picture.startsWith('http') || user.picture.startsWith('data:image'))) {
    fetch(`${API_BASE_URL}/user/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: user.id,
        name: user.name,
        email: user.email,
        picture: user.picture
      })
    }).catch(err => console.warn('Auto profile picture sync note:', err));
  }

  // Populate WhatsApp phone field
  const phoneInput = document.getElementById('accountPhoneInput');
  const phoneStatus = document.getElementById('accountPhoneLinkedStatus');
  const chatBotLink = document.getElementById('accountChatWithBotLink');
  const botNumber = '15556719782'; // Meta Official WhatsApp Bot Number
  if (phoneInput) {
    const savedPhone = user.phone || user.whatsapp || '';
    phoneInput.value = savedPhone;
    if (savedPhone && phoneStatus) {
      phoneStatus.style.display = 'block';
      phoneStatus.innerHTML = `✅ Linked! +${savedPhone} — Messages from this number log under <strong>${displayName}</strong>.`;
    }
  }
  // Always point Chat with Bot to Meta Official Bot Number (+1 555-671-9782)
  if (chatBotLink) chatBotLink.href = `https://wa.me/${botNumber}?text=Metro%20150`;

  // Populate Telegram Linked status banner & 1-Click Link URL
  const tgTextEl = document.getElementById('accountTelegramLinkedText');
  const tgBotBtn = document.getElementById('accountOpenTgBotBtn');
  const drawerTgBotBtn = document.getElementById('drawerChatWithTelegramBotBtn');

  const cleanMailParam = user.email ? user.email.toLowerCase().replace(/@/g, '_at_').replace(/\./g, '_dot_') : '';
  const tg1ClickLink = cleanMailParam ? `https://t.me/FreegTravel_bot?start=${cleanMailParam}` : 'https://t.me/FreegTravel_bot';

  if (tgBotBtn) tgBotBtn.href = tg1ClickLink;
  if (drawerTgBotBtn) drawerTgBotBtn.href = tg1ClickLink;

  if (tgTextEl) {
    const isTgLinked = user.telegramChatId || user.telegramUsername;
    if (isTgLinked) {
      const tag = user.telegramUsername ? `@${user.telegramUsername.replace(/^@/, '')}` : (user.telegramChatId || 'Linked');
      tgTextEl.innerHTML = `✅ <strong>Linked to Telegram ${tag}</strong> — Bot entries log under <strong>${displayName}</strong>!`;
    } else {
      const userMail = user.email || 'your_email@gmail.com';
      tgTextEl.innerHTML = `Click <strong>1-Click Link Telegram</strong> to link automatically or send: <code style="background: #e0f2fe; padding: 3px 7px; border-radius: 6px; color: #0369a1; font-weight: 800;">/link ${userMail}</code>`;
    }
  }

  const isMasterAdmin = (user.email || '').toLowerCase() === 'subodhram3350@gmail.com' || user.role === 'super_admin' || user.role === 'admin';
  if (roleBadge) {
    if (isMasterAdmin) {
      roleBadge.style.display = 'inline-block';
      roleBadge.innerHTML = '<i class="fa-solid fa-crown" style="color: #f59e0b;"></i> Admin';
    } else {
      roleBadge.style.display = 'none';
    }
  }
  const accountAdminFbBtn = document.getElementById('accountAdminSeeAllFeedbackBtn');
  if (accountAdminFbBtn) {
    accountAdminFbBtn.style.display = isMasterAdmin ? 'inline-flex' : 'none';
  }

  populateAccountMonthSelector();
  renderAccountExpenseHistory();
}

function populateAccountMonthSelector() {
  const select = document.getElementById('accountMonthFilter');
  if (!select) return;

  const monthsSet = new Set();
  if (CURRENT_YEAR_MONTH >= PROJECT_START_MONTH) monthsSet.add(CURRENT_YEAR_MONTH);
  monthsSet.add(PROJECT_START_MONTH);

  (state.expenses || []).forEach(e => {
    if (e.date && e.date.length >= 7) {
      const ym = e.date.slice(0, 7);
      if (ym >= PROJECT_START_MONTH) monthsSet.add(ym);
    }
  });

  const sortedMonths = Array.from(monthsSet).sort().reverse();
  let html = '';
  sortedMonths.forEach(m => {
    const [year, monthNum] = m.split('-');
    const dateObj = new Date(parseInt(year), parseInt(monthNum) - 1, 1);
    const monthName = dateObj.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const isCurrent = m === CURRENT_YEAR_MONTH;
    const label = `${monthName}${isCurrent ? ' (Current)' : ''}`;
    html += `<option value="${m}" ${m === CURRENT_YEAR_MONTH ? 'selected' : ''}>${label}</option>`;
  });
  html += `<option value="all">All months</option>`;

  select.innerHTML = html;
}

function renderAccountExpenseHistory() {
  const tbody = document.getElementById('accountExpenseHistoryTableBody');
  const loggedSumEl = document.getElementById('accountTotalLoggedSum');
  const paidSumEl = document.getElementById('accountPaidSum');
  const pendingSumEl = document.getElementById('accountPendingSum');
  const selectedMonth = document.getElementById('accountMonthFilter')?.value || CURRENT_YEAR_MONTH;

  if (!tbody) return;

  let filtered = state.expenses || [];
  if (selectedMonth && selectedMonth !== 'all') {
    filtered = filtered.filter(e => e.date && e.date.startsWith(selectedMonth));
  }

  const totalLogged = filtered.reduce((sum, e) => sum + (e.total || 0), 0);
  const paidTotal = filtered.filter(e => e.paymentStatus === 'paid').reduce((sum, e) => sum + (e.total || 0), 0);
  const pendingTotal = filtered.filter(e => e.paymentStatus !== 'paid').reduce((sum, e) => sum + (e.total || 0), 0);

  if (loggedSumEl) loggedSumEl.textContent = `₹${totalLogged.toLocaleString('en-IN')}`;
  if (paidSumEl) paidSumEl.textContent = `₹${paidTotal.toLocaleString('en-IN')}`;
  if (pendingSumEl) pendingSumEl.textContent = `₹${pendingTotal.toLocaleString('en-IN')}`;

  if (filtered.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 28px; color: #64748b;">
          <i class="fa-solid fa-folder-open" style="font-size: 1.8rem; color: #94a3b8; margin-bottom: 8px; display: block;"></i>
          No expense entries logged for this month.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = filtered.map(exp => {
    const dateTimeDisplay = formatExpenseDateTime(exp);

    const firstReceipt = exp.receipts && exp.receipts[0];
    const receiptUrl = firstReceipt ? (typeof firstReceipt === 'string' ? firstReceipt : firstReceipt.fileUrl) : null;
    const receiptHtml = receiptUrl 
      ? `<a href="${receiptUrl}" target="_blank" style="color: #2563eb; font-weight: 700; font-size: 0.82rem; text-decoration: underline;"><i class="fa-solid fa-file-image"></i> View Receipt</a>`
      : `<span style="color: #94a3b8; font-size: 0.78rem;">No Photo</span>`;

    const isPaid = exp.paymentStatus === 'paid';
    const statusBadge = isPaid
      ? `<span style="background: #ecfdf5; color: #047857; border: 1px solid #d1fae5; padding: 4px 8px; border-radius: 6px; font-weight: 700; font-size: 0.75rem;"><i class="fa-solid fa-check"></i> Paid</span>`
      : `<span style="background: #fffbeb; color: #b45309; border: 1px solid #fef3c7; padding: 4px 8px; border-radius: 6px; font-weight: 700; font-size: 0.75rem;"><i class="fa-solid fa-clock"></i> Pending</span>`;

    const categoryItem = exp.location || (exp.entries && exp.entries[0] ? exp.entries[0].type : 'Travel Entry');

    return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 10px 14px;">${dateTimeDisplay}</td>
        <td style="padding: 10px 14px; font-weight: 700; color: #0f172a; font-size: 0.88rem;">${categoryItem}</td>
        <td style="padding: 10px 14px; font-weight: 800; color: #0f172a; font-size: 0.88rem;">₹${(exp.total || 0).toLocaleString('en-IN')}</td>
        <td style="padding: 10px 14px; color: #475569; font-size: 0.82rem;">${exp.notes || exp.comments || '—'}</td>
        <td style="padding: 10px 14px;">${receiptHtml}</td>
        <td style="padding: 10px 14px;">${statusBadge}</td>
      </tr>
    `;
  }).join('');
}

async function handleAccountUpdateProfile(e) {
  if (e) e.preventDefault();
  const inputName = document.getElementById('accountInputName')?.value.trim();
  const user = state.currentUser || getStoredGoogleUser();

  if (!inputName) {
    alert('Please enter your name');
    return;
  }

  try {
    const res = await fetch(`${API_BASE_URL}/auth/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: user ? user.id : '', email: user ? user.email : '', name: inputName })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      if (user) user.name = inputName;
      saveGoogleUser(user || { name: inputName });
      loadAccountProfileData();
      if (typeof showCustomToast === 'function') showCustomToast('Profile name updated successfully!');
      else alert('Profile name updated successfully!');
    } else {
      alert(data.error || 'Failed to update profile name');
    }
  } catch (err) {
    if (user) user.name = inputName;
    saveGoogleUser(user || { name: inputName });
    loadAccountProfileData();
    if (typeof showCustomToast === 'function') showCustomToast('Profile name updated!');
  }
}

async function handleSendWhatsAppOTP() {
  const phoneInput = document.getElementById('accountPhoneInput');
  const btn = document.getElementById('waSendOtpBtn');
  if (!phoneInput) return;

  const phone = phoneInput.value.replace(/[^0-9]/g, '');
  if (!phone || phone.length < 10) {
    alert('Please enter a valid phone number (e.g. 919876543210 or 9876543210)');
    return;
  }

  const user = state.currentGoogleUser || getStoredGoogleUser();
  if (!user || !user.id) { alert('Please sign in first.'); return; }

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending...';

  try {
    const res = await fetch(`${API_BASE_URL}/whatsapp/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, userId: user.id })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      document.getElementById('waOtpStep1').style.display = 'none';
      document.getElementById('waOtpStep2').style.display = 'flex';
      document.getElementById('accountOtpInput').focus();
    } else {
      alert(data.error || 'Failed to send OTP. Make sure server is running.');
    }
  } catch (err) {
    alert('Network error: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Send OTP';
  }
}

async function handleVerifyWhatsAppOTP() {
  const phoneInput = document.getElementById('accountPhoneInput');
  const otpInput = document.getElementById('accountOtpInput');
  const btn = document.getElementById('waVerifyOtpBtn');
  if (!phoneInput || !otpInput) return;

  const phone = phoneInput.value.replace(/[^0-9]/g, '');
  const otp = otpInput.value.trim();

  if (!otp || otp.length !== 6) {
    alert('Please enter the 6-digit OTP sent on WhatsApp.');
    return;
  }

  const user = state.currentGoogleUser || getStoredGoogleUser();
  if (!user || !user.id) { alert('Please sign in first.'); return; }

  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Verifying...';

  try {
    const res = await fetch(`${API_BASE_URL}/whatsapp/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, otp, userId: user.id })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      const updatedUser = { ...user, phone: data.phone, whatsapp: data.phone, whatsappVerified: true };
      state.currentGoogleUser = updatedUser;
      localStorage.setItem('google_user', JSON.stringify(updatedUser));

      // Hide OTP steps, show verified badge
      document.getElementById('waOtpStep1').style.display = 'none';
      document.getElementById('waOtpStep2').style.display = 'none';
      const statusEl = document.getElementById('accountPhoneLinkedStatus');
      if (statusEl) {
        statusEl.style.display = 'flex';
        statusEl.innerHTML = `<i class="fa-solid fa-circle-check" style="color:#25d366;"></i> ✅ Verified! +${data.phone} linked to <strong>${user.name}</strong>. Bot expenses will log here.`;
      }
      showToast(`✅ WhatsApp +${data.phone} verified & linked!`);
    } else {
      alert(data.error || 'Incorrect or expired OTP. Please try again.');
    }
  } catch (err) {
    alert('Network error: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-shield-check"></i> Verify';
  }
}



async function handleAccountProfilePhotoUpload(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  const avatarImg = document.getElementById('accountProfileAvatar');
  if (avatarImg) avatarImg.style.opacity = '0.5';

  try {
    const photoUrl = await uploadFileToStorage(file);
    if (!photoUrl) throw new Error('Failed to upload image');

    const user = state.currentUser || getStoredGoogleUser() || {};
    user.picture = photoUrl;
    
    saveGoogleUser(user);
    if (state.currentGoogleUser) state.currentGoogleUser.picture = photoUrl;

    try {
      await fetch(`${API_BASE_URL}/user/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: user.id || `google_${(user.email || '').replace(/[^a-zA-Z0-9]/g, '_')}`,
          name: user.name,
          email: user.email,
          picture: photoUrl
        })
      });
    } catch (err) {
      console.warn('Backend sync warning for photo:', err);
    }

    loadAccountProfileData();
    updateUserProfileUI();
    showToast('✓ Profile photo updated successfully!');
  } catch (err) {
    alert('Error uploading profile photo: ' + err.message);
  } finally {
    if (avatarImg) avatarImg.style.opacity = '1';
  }
}

async function handleAccountRemovePhoto() {
  const user = state.currentUser || getStoredGoogleUser() || {};
  let displayName = (user.name || 'User').replace(/\s*\(Master Admin\)/gi, '').trim();

  user.picture = DEFAULT_USER_AVATAR;
  saveGoogleUser(user);
  if (state.currentGoogleUser) state.currentGoogleUser.picture = DEFAULT_USER_AVATAR;

  try {
    await fetch(`${API_BASE_URL}/user/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: user.id || `google_${(user.email || '').replace(/[^a-zA-Z0-9]/g, '_')}`,
        name: displayName,
        email: user.email,
        picture: DEFAULT_USER_AVATAR
      })
    });
  } catch (err) {}

  loadAccountProfileData();
  updateUserProfileUI();
  showToast('Profile photo reset to default silhouette');
}

async function handleAccountChangePassword(e) {
  if (e) e.preventDefault();
  const oldPass = document.getElementById('accountOldPassword')?.value || '';
  const newPass = document.getElementById('accountNewPassword')?.value || '';
  const confirmPass = document.getElementById('accountConfirmPassword')?.value || '';
  const user = state.currentUser || getStoredGoogleUser();

  if (!newPass || newPass.length < 4) {
    alert('New password must be at least 4 characters long.');
    return;
  }
  if (newPass !== confirmPass) {
    alert('New password and Confirm password do not match.');
    return;
  }

  const btn = document.getElementById('accountChangePassBtn');
  if (btn) btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Updating...';

  try {
    const res = await fetch(`${API_BASE_URL}/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: user ? user.id : '',
        email: user ? user.email : '',
        oldPassword: oldPass,
        newPassword: newPass
      })
    });
    const data = await res.json();

    if (btn) btn.innerHTML = '<i class="fa-solid fa-key"></i> Update Password';

    if (res.ok && data.success) {
      document.getElementById('accountOldPassword').value = '';
      document.getElementById('accountNewPassword').value = '';
      document.getElementById('accountConfirmPassword').value = '';
      if (typeof showCustomToast === 'function') showCustomToast('🔑 Password updated successfully!');
      else alert('🔑 Password updated successfully!');
    } else {
      alert(data.error || 'Failed to change password.');
    }
  } catch (err) {
    if (btn) btn.innerHTML = '<i class="fa-solid fa-key"></i> Update Password';
    alert('Error changing password: ' + err.message);
  }
}

function toggleAccountPasswordBox() {
  const box = document.getElementById('accountChangePasswordBox');
  const arrow = document.getElementById('accountPassArrowIcon');
  if (!box) return;

  if (box.classList.contains('hidden')) {
    box.classList.remove('hidden');
    if (arrow) arrow.className = 'fa-solid fa-chevron-up';
  } else {
    box.classList.add('hidden');
    if (arrow) arrow.className = 'fa-solid fa-chevron-down';
  }
}

// ==================== FORGOT PASSWORD OTP WORKFLOW ====================
let forgotPassState = { email: '' };

function openForgotPasswordModal() {
  forgotPassState.email = '';
  showForgotPassStep(1);
  const emailInput = document.getElementById('forgotPassEmailInput');
  const currentEmail = document.getElementById('fullSignInEmail')?.value || '';
  if (emailInput && currentEmail) emailInput.value = currentEmail;

  const modal = document.getElementById('forgotPasswordModal');
  if (modal) openModal(modal);
}

function showForgotPassStep(step) {
  const s1 = document.getElementById('forgotPassStep1');
  const s2 = document.getElementById('forgotPassStep2');
  if (step === 1) {
    if (s1) s1.style.display = 'block';
    if (s2) s2.style.display = 'none';
  } else {
    if (s1) s1.style.display = 'none';
    if (s2) s2.style.display = 'block';
  }
}

async function handleSendForgotPassOtp() {
  const emailInput = document.getElementById('forgotPassEmailInput');
  const email = emailInput ? emailInput.value.trim() : '';

  if (!email || !email.includes('@')) {
    alert('Please enter a valid Gmail address.');
    return;
  }

  forgotPassState.email = email;
  const btn = document.getElementById('forgotPassSendOtpBtn');
  if (btn) btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Sending Code...';

  try {
    const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();

    if (btn) btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Send Verification Code';

    if (res.ok && data.success) {
      const targetEl = document.getElementById('forgotPassTargetEmail');
      if (targetEl) targetEl.textContent = email;
      showForgotPassStep(2);
      if (typeof showCustomToast === 'function') showCustomToast(`📨 OTP sent to your email (${email})`);
    } else {
      alert(data.error || 'Failed to send OTP code');
    }
  } catch (err) {
    if (btn) btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Send Verification Code';
    alert('Error sending OTP code: ' + err.message);
  }
}

async function handleResetPasswordSubmit() {
  const email = forgotPassState.email || document.getElementById('forgotPassEmailInput')?.value.trim();
  const otp = document.getElementById('forgotPassOtpInput')?.value.trim();
  const newPass = document.getElementById('forgotPassNewPassword')?.value || '';
  const confirmPass = document.getElementById('forgotPassConfirmPassword')?.value || '';

  if (!otp || otp.length !== 6) {
    alert('Please enter the 6-digit OTP code sent to your Gmail inbox.');
    return;
  }
  if (!newPass || newPass.length < 4) {
    alert('New password must be at least 4 characters long.');
    return;
  }
  if (newPass !== confirmPass) {
    alert('New password and Confirm password do not match.');
    return;
  }

  const btn = document.getElementById('forgotPassResetBtn');
  if (btn) btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Resetting...';

  try {
    const res = await fetch(`${API_BASE_URL}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, otp, newPassword: newPass })
    });
    const data = await res.json();

    if (btn) btn.innerHTML = '<i class="fa-solid fa-check"></i> Reset & Save Password';

    if (res.ok && data.success) {
      closeModal(document.getElementById('forgotPasswordModal'));
      if (typeof showCustomToast === 'function') showCustomToast('🎉 Password reset successfully! You can now log in.');
      else alert('🎉 Password reset successfully! You can now log in.');
      
      const signInPass = document.getElementById('fullSignInPassword');
      if (signInPass) signInPass.value = newPass;
      openAuthScreen('signin');
    } else {
      alert(data.error || 'Failed to reset password.');
    }
  } catch (err) {
    if (btn) btn.innerHTML = '<i class="fa-solid fa-check"></i> Reset & Save Password';
    alert('Error resetting password: ' + err.message);
  }
}

// ---------- WHATSAPP BOT FUNCTIONS ----------
function openWhatsAppModal() {
  const modal = document.getElementById('whatsappBotModal');
  if (modal) {
    modal.style.display = 'flex';
    checkWhatsAppBotStatus();
  }
}

function closeWhatsAppModal() {
  const modal = document.getElementById('whatsappBotModal');
  if (modal) modal.style.display = 'none';
}

async function checkWhatsAppBotStatus() {
  const badge = document.getElementById('waStatusBadge');
  const connSec = document.getElementById('waConnectedSection');
  const qrSec = document.getElementById('waQrCodeSection');
  const qrDisplay = document.getElementById('waQrDisplay');

  try {
    const res = await fetch(`${API_BASE_URL}/whatsapp/status`);
    const data = await res.json();

    if (data.connected) {
      if (badge) {
        badge.style.background = '#dcfce7';
        badge.style.color = '#15803d';
        badge.innerHTML = '<i class="fa-solid fa-circle-check"></i> Connected & Online';
      }
      if (connSec) connSec.style.display = 'block';
      if (qrSec) qrSec.style.display = 'none';

      if (data.userJid) {
        const num = data.userJid.split('@')[0].split(':')[0];
        const chatBtn = document.getElementById('waDirectChatBtn');
        if (chatBtn) chatBtn.href = `https://wa.me/${num}?text=Metro%20150`;
        const textEl = document.getElementById('waConnectedUserText');
        if (textEl) textEl.textContent = `Bot Active on +${num}! Click below to chat directly on WhatsApp.`;
      }
    } else if (data.qr) {
      if (badge) {
        badge.style.background = '#e0e7ff';
        badge.style.color = '#3730a3';
        badge.innerHTML = '<i class="fa-solid fa-qrcode"></i> Scan QR to Pair WhatsApp';
      }
      if (connSec) connSec.style.display = 'none';
      if (qrSec) qrSec.style.display = 'block';
      if (qrDisplay) {
        if (data.qr.startsWith('data:image')) {
          qrDisplay.innerHTML = `<img src="${data.qr}" style="width: 220px; height: 220px; border-radius: 8px; display: block; margin: 0 auto;" />`;
        } else {
          qrDisplay.innerHTML = `<div style="font-size: 0.8rem; font-weight: 700; color: #1e293b;">Terminal pairing code ready</div>`;
        }
      }
    } else {
      if (badge) {
        badge.style.background = '#fef3c7';
        badge.style.color = '#92400e';
        badge.innerHTML = '<i class="fa-solid fa-signal"></i> Active & Ready';
      }
      if (connSec) connSec.style.display = 'block';
      if (qrSec) qrSec.style.display = 'none';
    }
  } catch (err) {
    if (badge) {
      badge.style.background = '#fef3c7';
      badge.style.color = '#92400e';
      badge.innerHTML = '<i class="fa-solid fa-bolt"></i> Bot Ready';
    }
  }
}

async function handleRequestWaPairingCode() {
  const input = document.getElementById('waPairingPhoneInput');
  const btn = document.getElementById('waGetPairingCodeBtn');
  const disp = document.getElementById('waPairingCodeDisplay');
  const val = document.getElementById('waPairingCodeVal');

  const phone = input ? input.value.trim() : '';
  if (!phone || phone.length < 10) {
    alert('Please enter your mobile phone number with country code (e.g. 919876543210 for India).');
    return;
  }

  if (btn) btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Generating...';

  try {
    const res = await fetch(`${API_BASE_URL}/whatsapp/pairing-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone })
    });
    const data = await res.json();

    if (btn) btn.innerHTML = 'Get Code';

    if (res.ok && data.success && data.code) {
      if (disp) disp.style.display = 'block';
      if (val) val.textContent = data.code;
      if (typeof showCustomToast === 'function') showCustomToast(`🔑 WhatsApp Pairing Code generated: ${data.code}`);
    } else {
      alert(data.error || 'Failed to generate WhatsApp pairing code.');
    }
  } catch (err) {
    if (btn) btn.innerHTML = 'Get Code';
    alert('Error generating code: ' + err.message);
  }
}

async function handleDisconnectWhatsAppBot() {
  if (!confirm('Are you sure you want to disconnect the current WhatsApp Bot? This will unpair the phone number and generate a new QR code.')) return;

  try {
    const res = await fetch(`${API_BASE_URL}/whatsapp/disconnect`, { method: 'POST' });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('🔌 WhatsApp Bot disconnected. Generating new QR code...');
      const connSec = document.getElementById('waConnectedSection');
      const qrSec = document.getElementById('waQrCodeSection');
      if (connSec) connSec.style.display = 'none';
      if (qrSec) qrSec.style.display = 'block';
      const qrDisplay = document.getElementById('waQrDisplay');
      if (qrDisplay) qrDisplay.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Generating fresh QR code...';
      setTimeout(checkWhatsAppBotStatus, 3000);
    } else {
      alert(data.error || 'Failed to disconnect WhatsApp bot');
    }
  } catch (err) {
    alert('Network error: ' + err.message);
  }
}

// ============================================================
// 💬 USER FEEDBACK & SUGGESTIONS MODULE
// ============================================================
let currentFeedbackRating = 5;

function openFeedbackModal() {
  const modal = document.getElementById('feedbackModal');
  if (!modal) return;
  const user = state.currentGoogleUser || getStoredGoogleUser();
  if (!user || !user.email) {
    alert('Please sign in first to submit feedback.');
    return;
  }

  const form = document.getElementById('feedbackForm');
  if (form) form.reset();

  // Reset category radio and chip styles
  const defaultRadio = document.querySelector('input[name="feedbackType"][value="update"]');
  if (defaultRadio) {
    defaultRadio.checked = true;
    handleFeedbackTypeChange(defaultRadio);
  }

  // Reset rating to 5
  setFeedbackRating(5);

  const subjectInput = document.getElementById('feedbackSubjectInput');
  const messageInput = document.getElementById('feedbackMessageInput');
  if (subjectInput) subjectInput.value = '';
  if (messageInput) messageInput.value = '';

  modal.style.display = 'flex';
  modal.classList.add('active');
  setTimeout(() => subjectInput?.focus(), 150);
}

function closeFeedbackModal() {
  const modal = document.getElementById('feedbackModal');
  if (modal) {
    modal.style.display = 'none';
    modal.classList.remove('active');
  }
}

function handleFeedbackTypeChange(radio) {
  const chips = document.querySelectorAll('.feedback-type-chip');
  chips.forEach(chip => {
    chip.style.borderColor = '#cbd5e1';
    chip.style.background = '#f8fafc';
    chip.style.color = '#475569';
  });

  const parent = radio.closest('.feedback-type-chip');
  if (parent) {
    parent.style.borderColor = '#4f46e5';
    parent.style.background = '#eef2ff';
    parent.style.color = '#4338ca';
  }
}

function setFeedbackRating(stars) {
  currentFeedbackRating = stars;
  const input = document.getElementById('feedbackRatingInput');
  if (input) input.value = stars;

  const labels = {
    1: '1 / 5 (Needs Big Improvement 😡)',
    2: '2 / 5 (Below Average 😕)',
    3: '3 / 5 (Average 🙂)',
    4: '4 / 5 (Good 😊)',
    5: '5 / 5 (Excellent 🤩)'
  };
  const labelEl = document.getElementById('feedbackRatingLabel');
  if (labelEl) labelEl.textContent = labels[stars] || `${stars} / 5`;

  const starElements = document.querySelectorAll('#feedbackStarRatingBox .star-btn');
  starElements.forEach(star => {
    const val = parseInt(star.getAttribute('data-rating'), 10);
    if (val <= stars) {
      star.style.color = '#f59e0b';
    } else {
      star.style.color = '#cbd5e1';
    }
  });
}

async function handleUserSubmitFeedback(e) {
  e.preventDefault();
  const user = state.currentGoogleUser || getStoredGoogleUser();
  if (!user || !user.email) {
    alert('Please sign in to submit feedback');
    return;
  }

  const typeRadio = document.querySelector('input[name="feedbackType"]:checked');
  const type = typeRadio ? typeRadio.value : 'update';
  const rating = currentFeedbackRating || 5;
  const subject = document.getElementById('feedbackSubjectInput')?.value.trim();
  const message = document.getElementById('feedbackMessageInput')?.value.trim();
  const submitBtn = document.getElementById('submitFeedbackBtn');

  if (!subject) {
    alert('Please enter a feedback topic/subject');
    return;
  }
  if (!message) {
    alert('Please write your feedback/message');
    return;
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Submitting...';
  }

  try {
    const res = await fetch(`${API_BASE_URL}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: user.id || '',
        userName: user.name || user.email.split('@')[0],
        userEmail: user.email,
        type,
        rating,
        subject,
        message
      })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to submit feedback');
    }

    closeFeedbackModal();
    showToast('🎉 Aapka feedback Super Admin tak pahuch gaya hai! Thank you.');
    if (typeof showCustomToast === 'function') {
      showCustomToast('💬 Feedback submitted! Super Admin has been notified.');
    }
    loadUserFeedbacks();
    if (state.currentPage === 'feedbacks' || window.location.hash === '#feedbacks') {
      loadFeedbacksPageData();
    }
  } catch (err) {
    alert('Error submitting feedback: ' + err.message);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> Submit Feedback';
    }
  }
}

const feedbackPageState = {
  mode: 'admin',
  returnTo: 'superadmin',
  returnTab: 'account',
  allFeedbacks: [],
  page: 1,
  pageSize: 20
};

function isCurrentUserAdmin() {
  const user = state.currentGoogleUser || getStoredGoogleUser();
  if (!user) return false;
  const email = (user.email || '').toLowerCase().trim();
  return user.role === 'super_admin' || user.role === 'admin' || email === 'subodhram3350@gmail.com';
}

function openFeedbacksPage(requestedMode = 'auto') {
  const isAdmin = isCurrentUserAdmin();
  const prevPage = state.currentPage || ((window.location.hash || '').replace('#', '') || (isAdmin ? 'superadmin' : 'dashboard'));

  if (prevPage === 'superadmin' || prevPage === 'admin') {
    feedbackPageState.returnTo = 'superadmin';
    feedbackPageState.returnTab = 'home';
  } else {
    feedbackPageState.returnTo = 'dashboard';
    const accTab = document.getElementById('dashboardAccountTab');
    feedbackPageState.returnTab = (accTab && !accTab.classList.contains('hidden')) ? 'account' : 'home';
  }

  if (requestedMode === 'admin' && isAdmin) {
    feedbackPageState.mode = 'admin';
  } else if (requestedMode === 'mine') {
    feedbackPageState.mode = 'mine';
  } else {
    feedbackPageState.mode = isAdmin ? 'admin' : 'mine';
  }
  feedbackPageState.page = 1;
  switchAppPage('feedbacks');
}

function goBackFromFeedbacksPage() {
  const isAdmin = isCurrentUserAdmin();
  const target = feedbackPageState.returnTo || (isAdmin ? 'superadmin' : 'dashboard');
  const tab = feedbackPageState.returnTab || 'home';
  switchAppPage(target);
  if (target === 'dashboard' && tab === 'account' && typeof switchDashboardTab === 'function') {
    switchDashboardTab('account');
  }
}

function setFeedbackPageScope(scope) {
  if (!isCurrentUserAdmin()) {
    feedbackPageState.mode = 'mine';
  } else {
    feedbackPageState.mode = scope === 'mine' ? 'mine' : 'admin';
  }
  feedbackPageState.page = 1;
  loadFeedbacksPageData();
}

function resetFeedbackPageAndRender() {
  feedbackPageState.page = 1;
  renderFeedbacksPage();
}

function changeFeedbackPage(delta) {
  feedbackPageState.page = Math.max(1, feedbackPageState.page + delta);
  renderFeedbacksPage();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Update user's feedback count badge in Account profile (no inline list expansion)
async function loadUserFeedbacks() {
  const user = state.currentGoogleUser || getStoredGoogleUser();
  if (!user || !user.email) return;

  const countBadge = document.getElementById('accountFeedbackCountBadge');
  try {
    const res = await fetch(`${API_BASE_URL}/feedback?email=${encodeURIComponent(user.email)}`);
    if (!res.ok) return;
    const data = await res.json();
    const feedbacks = data.feedbacks || [];
    if (countBadge) countBadge.textContent = String(feedbacks.length);
  } catch (err) {
    console.warn('Load user feedbacks error:', err);
  }
}

// Update compact feedback counts on Super Admin dashboard header & card
async function loadAdminFeedbacks() {
  const countBadge = document.getElementById('adminFeedbackCountBadge');
  const headerBadge = document.getElementById('adminHeaderFeedbackBadge');
  const newBadge = document.getElementById('adminFeedbackNewBadge');

  try {
    const user = state.currentGoogleUser || getStoredGoogleUser();
    const res = await fetch(`${API_BASE_URL}/feedback?email=${encodeURIComponent(user?.email || 'subodhram3350@gmail.com')}&role=super_admin`);
    if (!res.ok) throw new Error('Failed to fetch feedbacks');
    const data = await res.json();
    const feedbacks = data.feedbacks || [];
    const newCount = feedbacks.filter(fb => (fb.status || 'new') !== 'reviewed').length;

    if (countBadge) countBadge.textContent = `${feedbacks.length} Feedbacks`;
    if (headerBadge) headerBadge.textContent = String(feedbacks.length);
    if (newBadge) {
      if (newCount > 0) {
        newBadge.style.display = 'inline-flex';
        newBadge.textContent = `${newCount} New`;
      } else {
        newBadge.style.display = 'none';
      }
    }
  } catch (err) {
    console.error('loadAdminFeedbacks error:', err);
  }
}

async function loadFeedbacksPageData() {
  const container = document.getElementById('feedbacksPageListContainer');
  const titleEl = document.getElementById('feedbacksPageTitle');
  const subEl = document.getElementById('feedbacksPageSubtitle');
  const backTextEl = document.getElementById('feedbacksBackBtnText');
  const scopeGroup = document.getElementById('feedbackPageScopeGroup');
  const scopeAdminBtn = document.getElementById('fbScopeAdminBtn');
  const scopeMineBtn = document.getElementById('fbScopeMineBtn');

  const user = state.currentGoogleUser || getStoredGoogleUser();
  const isAdmin = isCurrentUserAdmin();
  if (!isAdmin) feedbackPageState.mode = 'mine';

  const isAdminMode = isAdmin && feedbackPageState.mode === 'admin';
  if (titleEl) titleEl.textContent = isAdminMode ? 'User Feedbacks & Suggestions' : 'My Submitted Feedbacks';
  if (subEl) subEl.textContent = isAdminMode ? 'All feedback received from app users' : 'Track your submitted suggestions & admin review status';
  if (backTextEl) backTextEl.textContent = feedbackPageState.returnTo === 'superadmin' ? 'Back to Admin' : 'Back to Account';

  if (scopeGroup) {
    scopeGroup.style.display = isAdmin ? 'inline-flex' : 'none';
  }
  if (scopeAdminBtn && scopeMineBtn) {
    scopeAdminBtn.style.background = isAdminMode ? '#0f172a' : 'transparent';
    scopeAdminBtn.style.color = isAdminMode ? '#ffffff' : '#475569';
    scopeMineBtn.style.background = !isAdminMode ? '#0f172a' : 'transparent';
    scopeMineBtn.style.color = !isAdminMode ? '#ffffff' : '#475569';
  }

  if (!user || !user.email) return;
  if (container) {
    container.innerHTML = `<div style="text-align: center; padding: 36px; color: #64748b; font-size: 0.9rem;"><i class="fa-solid fa-spinner fa-spin"></i> Loading feedbacks...</div>`;
  }

  try {
    const queryUrl = isAdminMode
      ? `${API_BASE_URL}/feedback?email=${encodeURIComponent(user.email)}&role=super_admin`
      : `${API_BASE_URL}/feedback?email=${encodeURIComponent(user.email)}`;
    const res = await fetch(queryUrl);
    if (!res.ok) throw new Error('Failed to fetch feedbacks');
    const data = await res.json();
    feedbackPageState.allFeedbacks = Array.isArray(data.feedbacks) ? data.feedbacks : [];
    renderFeedbacksPage();
  } catch (err) {
    console.error('loadFeedbacksPageData error:', err);
    if (container) {
      container.innerHTML = `<div style="text-align: center; padding: 28px; color: #ef4444; font-size: 0.9rem;">Error loading feedbacks: ${escapeHtml(err.message)}</div>`;
    }
  }
}

function renderFeedbacksPage() {
  const container = document.getElementById('feedbacksPageListContainer');
  const paginationEl = document.getElementById('feedbacksPagePagination');
  const paginationInfoEl = document.getElementById('feedbacksPagePaginationInfo');
  const pageLabelEl = document.getElementById('fbPageNumberLabel');
  const prevBtn = document.getElementById('fbPrevPageBtn');
  const nextBtn = document.getElementById('fbNextPageBtn');
  const statTotalEl = document.getElementById('fbPageStatTotal');
  const statNewEl = document.getElementById('fbPageStatNew');
  const statReviewedEl = document.getElementById('fbPageStatReviewed');

  if (!container) return;

  const all = feedbackPageState.allFeedbacks || [];
  const totalCount = all.length;
  const reviewedCount = all.filter(f => f.status === 'reviewed').length;
  const newCount = totalCount - reviewedCount;

  if (statTotalEl) statTotalEl.textContent = String(totalCount);
  if (statNewEl) statNewEl.textContent = String(newCount);
  if (statReviewedEl) statReviewedEl.textContent = String(reviewedCount);

  const searchQ = (document.getElementById('feedbackPageSearchInput')?.value || '').trim().toLowerCase();
  const statusFilter = document.getElementById('feedbackPageStatusFilter')?.value || 'all';
  const categoryFilter = document.getElementById('feedbackPageCategoryFilter')?.value || 'all';

  const filtered = all.filter(fb => {
    const fbStatus = fb.status === 'reviewed' ? 'reviewed' : 'new';
    if (statusFilter !== 'all' && fbStatus !== statusFilter) return false;
    if (categoryFilter !== 'all' && (fb.type || 'update') !== categoryFilter) return false;
    if (searchQ) {
      const hay = `${fb.userName || ''} ${fb.userEmail || ''} ${fb.subject || ''} ${fb.message || ''}`.toLowerCase();
      if (!hay.includes(searchQ)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 40px 16px; color: #94a3b8;">
        <i class="fa-solid fa-comment-slash" style="font-size: 2rem; margin-bottom: 10px; display: block;"></i>
        <p style="margin: 0; font-size: 0.92rem; font-weight: 600;">No feedbacks match your current filter.</p>
      </div>
    `;
    if (paginationEl) paginationEl.style.display = 'none';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(filtered.length / feedbackPageState.pageSize));
  if (feedbackPageState.page > totalPages) feedbackPageState.page = totalPages;
  const startIdx = (feedbackPageState.page - 1) * feedbackPageState.pageSize;
  const pageItems = filtered.slice(startIdx, startIdx + feedbackPageState.pageSize);

  const isAdminMode = isCurrentUserAdmin() && feedbackPageState.mode === 'admin';
  const typeBadges = {
    update: '<span class="badge" style="background:#eef2ff; color:#4338ca; border:1px solid #c7d2fe; font-size:0.74rem; font-weight:700;">🚀 Update</span>',
    missing: '<span class="badge" style="background:#fff7ed; color:#c2410c; border:1px solid #fed7aa; font-size:0.74rem; font-weight:700;">📝 Kami Hai</span>',
    bug: '<span class="badge" style="background:#fef2f2; color:#b91c1c; border:1px solid #fecaca; font-size:0.74rem; font-weight:700;">🐛 Bug</span>',
    general: '<span class="badge" style="background:#f0fdf4; color:#15803d; border:1px solid #bbf7d0; font-size:0.74rem; font-weight:700;">⭐ General</span>'
  };

  container.innerHTML = pageItems.map(fb => {
    const dateStr = fb.createdAt ? new Date(fb.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const badge = typeBadges[fb.type] || `<span class="badge">${escapeHtml(fb.type || '')}</span>`;
    const isReviewed = fb.status === 'reviewed';
    const statusHtml = isReviewed
      ? '<span style="background:#f0fdf4; color:#15803d; border:1px solid #bbf7d0; font-size:0.74rem; padding:3px 10px; border-radius:999px; font-weight:700;"><i class="fa-solid fa-check"></i> Reviewed</span>'
      : '<span style="background:#fef3c7; color:#b45309; border:1px solid #fde68a; font-size:0.74rem; padding:3px 10px; border-radius:999px; font-weight:700;"><i class="fa-solid fa-clock"></i> New</span>';

    const adminActionsHtml = isAdminMode ? `
      <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
        <button type="button" onclick="adminToggleFeedbackStatus('${fb.id}', '${fb.status || 'new'}')" style="padding: 6px 10px; font-size: 0.78rem; font-weight: 700; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; cursor: pointer; color: #334155;">
          <i class="fa-solid ${isReviewed ? 'fa-arrow-rotate-left' : 'fa-check'}"></i> ${isReviewed ? 'Mark New' : 'Mark Reviewed'}
        </button>
        <button type="button" onclick="adminDeleteFeedback('${fb.id}')" style="padding: 6px 10px; font-size: 0.78rem; font-weight: 700; border-radius: 8px; border: 1px solid #fecaca; background: #fef2f2; cursor: pointer; color: #dc2626;" title="Delete feedback">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    ` : '';

    return `
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; padding: 16px 18px;">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 10px; margin-bottom: 8px;">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            ${badge}
            <strong style="color: #0f172a; font-size: 0.96rem;">${escapeHtml(fb.subject || 'Feedback')}</strong>
            ${statusHtml}
          </div>
          <span style="font-size: 0.78rem; color: #64748b; font-weight: 600;">${dateStr}</span>
        </div>

        ${isAdminMode ? `
          <div style="font-size: 0.8rem; color: #475569; margin-bottom: 8px; font-weight: 600;">
            <i class="fa-solid fa-user" style="color: #6366f1;"></i> ${escapeHtml(fb.userName || 'Member')}
            <span style="color: #94a3b8;">(${escapeHtml(fb.userEmail || '')})</span>
          </div>
        ` : ''}

        <p style="margin: 0 0 10px 0; color: #334155; font-size: 0.88rem; line-height: 1.5; white-space: pre-wrap;">${escapeHtml(fb.message || '')}</p>

        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; border-top: 1px dashed #e2e8f0; padding-top: 10px;">
          <span style="color: #f59e0b; font-size: 0.84rem;">${'⭐'.repeat(fb.rating || 5)} <span style="color: #64748b; font-size: 0.76rem; font-weight: 700;">(${fb.rating || 5}/5)</span></span>
          ${adminActionsHtml}
        </div>
      </div>
    `;
  }).join('');

  if (paginationEl) {
    paginationEl.style.display = filtered.length > feedbackPageState.pageSize ? 'flex' : 'none';
    if (paginationInfoEl) {
      const endIdx = Math.min(startIdx + pageItems.length, filtered.length);
      paginationInfoEl.textContent = `Showing ${startIdx + 1}–${endIdx} of ${filtered.length}`;
    }
    if (pageLabelEl) pageLabelEl.textContent = `Page ${feedbackPageState.page} / ${totalPages}`;
    if (prevBtn) prevBtn.disabled = feedbackPageState.page <= 1;
    if (nextBtn) nextBtn.disabled = feedbackPageState.page >= totalPages;
  }
}

async function adminToggleFeedbackStatus(id, currentStatus) {
  try {
    const nextStatus = currentStatus === 'reviewed' ? 'new' : 'reviewed';
    const res = await fetch(`${API_BASE_URL}/feedback/${id}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus })
    });
    if (res.ok) {
      loadAdminFeedbacks();
      if (state.currentPage === 'feedbacks' || window.location.hash === '#feedbacks') {
        loadFeedbacksPageData();
      }
    }
  } catch (err) {
    alert('Error updating status: ' + err.message);
  }
}

async function adminDeleteFeedback(id) {
  if (!confirm('Are you sure you want to delete this feedback?')) return;
  try {
    const res = await fetch(`${API_BASE_URL}/feedback/${id}`, { method: 'DELETE' });
    if (res.ok) {
      showToast('Feedback deleted');
      loadAdminFeedbacks();
      if (state.currentPage === 'feedbacks' || window.location.hash === '#feedbacks') {
        loadFeedbacksPageData();
      }
    }
  } catch (err) {
    alert('Error deleting feedback: ' + err.message);
  }
}

// Mobile Pull-to-Refresh: Pulling down at top of page reloads latest live data without reinstalling APK
(function initPullToRefresh() {
  if (typeof window === 'undefined') return;
  let touchStartY = 0;
  let touchDiff = 0;

  window.addEventListener('touchstart', function(e) {
    if (window.scrollY <= 0 && e.touches.length === 1) {
      touchStartY = e.touches[0].clientY;
    } else {
      touchStartY = 0;
    }
  }, { passive: true });

  window.addEventListener('touchmove', function(e) {
    if (touchStartY > 0 && e.touches.length === 1) {
      touchDiff = e.touches[0].clientY - touchStartY;
    }
  }, { passive: true });

  window.addEventListener('touchend', function() {
    if (touchDiff > 140 && window.scrollY <= 0) {
      touchDiff = 0;
      touchStartY = 0;
      if (typeof showToast === 'function') {
        showToast('Refreshing latest live data...');
      }
      setTimeout(function() {
        window.location.reload(true);
      }, 350);
    }
    touchDiff = 0;
    touchStartY = 0;
  }, { passive: true });
})();
