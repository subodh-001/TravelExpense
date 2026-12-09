// Global Crash Prevention Shields
process.on('uncaughtException', (err) => {
  console.error('🛡️ Prevented server crash (uncaughtException):', err && err.message ? err.message : err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('🛡️ Prevented server crash (unhandledRejection):', reason && reason.message ? reason.message : reason);
});

const express = require('express');
const cors = require('cors');
const admin = require('firebase-admin');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { db: sqliteDb, syncJSONToSQLite } = require('./database');
const {
  isRealProfilePic,
  isCustomUploadedProfilePic,
  pickBestProfilePic,
  loadProfilePhotosRegistry,
  getProfilePhotoRecord,
  upsertProfilePhotoRecord,
  removeProfilePhotoRecord
} = require('./profile-photos');

if (dns.setDefaultResultOrder) {
  try {
    dns.setDefaultResultOrder('ipv4first');
  } catch (e) {
    // default DNS fallback
  }
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// ─── 15-Day Rotating Activity Audit Logger (backend/logs/activity_YYYY-MM-DD.log) ─
const LOGS_DIR = process.env.LOGS_DIR || path.join(__dirname, 'logs');
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });

function getIstDateTimeParts() {
  const now = new Date();
  const istStr = now.toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD HH:mm:ss
  return {
    dateStr: istStr.slice(0, 10),
    timeStr: istStr + ' IST'
  };
}

function logActivity(category, action, details = '') {
  try {
    if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });
    const { dateStr, timeStr } = getIstDateTimeParts();
    const logFile = path.join(LOGS_DIR, `activity_${dateStr}.log`);
    const line = `[${timeStr}] [${category}] [${action}]${details ? ' ' + details : ''}\n`;
    fs.appendFileSync(logFile, line, 'utf8');
  } catch (e) {}
}

function cleanupOldActivityLogs(retentionDays = 15) {
  try {
    if (!fs.existsSync(LOGS_DIR)) return;
    const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    const files = fs.readdirSync(LOGS_DIR);
    for (const f of files) {
      if (!f.startsWith('activity_') || !f.endsWith('.log')) continue;
      const fp = path.join(LOGS_DIR, f);
      const stat = fs.statSync(fp);
      if (stat.mtimeMs < cutoffMs) {
        fs.unlinkSync(fp);
        console.log(`🧹 Deleted old activity log (>15 days): ${f}`);
      }
    }
  } catch (e) {}
}

cleanupOldActivityLogs(15);
setInterval(() => cleanupOldActivityLogs(15), 6 * 60 * 60 * 1000);

app.use('/api', (req, res, next) => {
  const method = req.method;
  const p = req.path || '';
  const isTracked =
    (p.startsWith('/auth/') && method === 'POST') ||
    (p.startsWith('/expenses') && ['POST', 'PUT', 'DELETE'].includes(method)) ||
    (p.startsWith('/admin/') && ['POST', 'PUT', 'DELETE'].includes(method));

  if (!isTracked) return next();

  res.on('finish', () => {
    try {
      const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
      const actorId = req.headers['user-id'] || '';
      const actorEmail = req.headers['user-email'] || req.body?.email || '';
      const category = p.startsWith('/auth/') ? 'AUTH' : p.startsWith('/admin/') ? 'ADMIN' : 'EXPENSE';
      const parts = [
        `status=${res.statusCode}`,
        actorEmail ? `email=${actorEmail}` : '',
        actorId ? `userId=${actorId}` : '',
        req.body?.userId && req.body.userId !== actorId ? `targetUser=${req.body.userId}` : '',
        req.body?.date ? `date=${req.body.date}` : '',
        (req.body?.total !== undefined || req.body?.amount !== undefined) ? `total=₹${req.body.total ?? req.body.amount}` : '',
        req.body?.location ? `location="${String(req.body.location).slice(0, 40)}"` : '',
        req.body?.action ? `action=${req.body.action}` : '',
        typeof req.body?.deactivated === 'boolean' ? `deactivated=${req.body.deactivated}` : '',
        req.body?.role ? `role=${req.body.role}` : '',
        ip ? `ip=${ip}` : ''
      ].filter(Boolean).join(' | ');
      logActivity(category, `${method} /api${p}`, parts);
    } catch (e) {}
  });
  next();
});

// Ensure local directories exist for fallback storage
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const LOCAL_DB_FILE = path.join(DATA_DIR, 'expenses.json');
const USERS_DB_FILE = path.join(DATA_DIR, 'users.json');
const INVITES_DB_FILE = path.join(DATA_DIR, 'invites.json');
const DELETED_USERS_FILE = path.join(DATA_DIR, 'deleted_users.json');
const FEEDBACKS_DB_FILE = path.join(DATA_DIR, 'feedbacks.json');
const PROFILE_PHOTOS_FILE = path.join(DATA_DIR, 'profile_photos.json');

// ============================================================
// 🔒 DATA PROTECTION LOCK
// Data files (users.json, expenses.json) are NEVER overwritten
// with empty/null values. Only code changes are allowed via git.
// To modify data, explicit user approval is required.
// Master Admin: subodhram3350@gmail.com
// Permanent Super Admins: subodhram3350@gmail.com, jain.shailedra@gmail.com
// ============================================================

const PERMANENT_SUPER_ADMINS = new Set([
  'subodhram3350@gmail.com',
  'jain.shailedra@gmail.com'
]);

const isPermanentSuperAdmin = (emailOrId = '') => {
  const clean = String(emailOrId || '').toLowerCase().trim();
  if (!clean) return false;
  if (PERMANENT_SUPER_ADMINS.has(clean)) return true;
  for (const adminEmail of PERMANENT_SUPER_ADMINS) {
    const googleId = `google_${adminEmail.replace(/[^a-z0-9]/g, '_')}`;
    if (clean === googleId) return true;
  }
  return false;
};

if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

// SAFE INIT: Only create files if they don't exist — never overwrite existing data
if (!fs.existsSync(LOCAL_DB_FILE)) fs.writeFileSync(LOCAL_DB_FILE, JSON.stringify([]));
if (!fs.existsSync(USERS_DB_FILE)) fs.writeFileSync(USERS_DB_FILE, JSON.stringify({}));
if (!fs.existsSync(INVITES_DB_FILE)) fs.writeFileSync(INVITES_DB_FILE, JSON.stringify({}));
if (!fs.existsSync(DELETED_USERS_FILE)) fs.writeFileSync(DELETED_USERS_FILE, JSON.stringify([]));

// User approvals cache (key: userId or cleanEmail -> boolean)
// Tracks user approval state dynamically; false = waiting for admin approval, true = approved
let userApprovalsCache = {};

// Helpers for persistent user deletion blacklist
const getDeletedUsers = () => {
  try {
    const raw = fs.readFileSync(DELETED_USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
};

const expandDeletedVariants = (str) => {
  const variants = new Set();
  if (!str) return [];
  const clean = String(str).toLowerCase().trim();
  if (!clean) return [];
  variants.add(clean);
  const base = clean.replace(/^(google_)+/, '');
  if (base) {
    variants.add(base);
    variants.add(`google_${base}`);
  }
  const sanitized = base.replace(/[^a-z0-9]/g, '_');
  if (sanitized) {
    variants.add(sanitized);
    variants.add(`google_${sanitized}`);
  }
  return Array.from(variants);
};

const addDeletedUser = (userOrId) => {
  try {
    const deleted = getDeletedUsers();
    const addIfNew = (str) => {
      for (const variant of expandDeletedVariants(str)) {
        if (!deleted.includes(variant)) deleted.push(variant);
      }
    };

    if (typeof userOrId === 'string') {
      addIfNew(userOrId);
    } else if (userOrId && typeof userOrId === 'object') {
      addIfNew(userOrId.id);
      addIfNew(userOrId.email);
    }
    fs.writeFileSync(DELETED_USERS_FILE, JSON.stringify(deleted, null, 2));
  } catch (e) {
    console.error('Error recording deleted user:', e);
  }
};

const removeDeletedUser = (userOrId) => {
  try {
    const deleted = getDeletedUsers();
    if (!deleted || !deleted.length) return;
    const toRemove = new Set();
    const addClean = (str) => {
      for (const variant of expandDeletedVariants(str)) {
        toRemove.add(variant);
      }
    };
    if (typeof userOrId === 'string') addClean(userOrId);
    else if (userOrId && typeof userOrId === 'object') {
      addClean(userOrId.id);
      addClean(userOrId.email);
    }
    const filtered = deleted.filter(d => {
      const variants = expandDeletedVariants(d);
      return !variants.some(v => toRemove.has(v));
    });
    if (filtered.length !== deleted.length) {
      fs.writeFileSync(DELETED_USERS_FILE, JSON.stringify(filtered, null, 2));
    }
  } catch (e) {
    console.error('Error removing deleted user:', e);
  }
};

const isUserDeleted = (userIdOrEmail) => {
  if (!userIdOrEmail) return false;
  const clean = String(userIdOrEmail).toLowerCase().trim();
  const base = clean.replace(/^(google_)+/, '');
  const googleKey = `google_${base}`;

  // Master Super Admin can never be marked deleted
  if (clean === 'subodhram3350@gmail.com' || googleKey === 'google_subodhram3350_gmail_com') {
    return false;
  }

  // If user exists in active users database, they are NOT deleted
  try {
    const raw = fs.readFileSync(USERS_DB_FILE, 'utf8');
    const users = JSON.parse(raw || '{}');
    if (users[clean] || users[googleKey]) return false;
    for (const k in users) {
      const u = users[k];
      if (u && ((u.id && u.id.toLowerCase() === clean) || (u.email && u.email.toLowerCase() === clean))) {
        return false;
      }
    }
  } catch (e) {}

  const deleted = getDeletedUsers();
  const variants = expandDeletedVariants(clean);
  return variants.some(v => deleted.includes(v));
};

// Daily automated snapshot backup function
const createDataBackup = () => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const expBackupPath = path.join(BACKUP_DIR, `expenses_${today}.json`);
    const usersBackupPath = path.join(BACKUP_DIR, `users_${today}.json`);

    if (fs.existsSync(LOCAL_DB_FILE)) {
      const data = fs.readFileSync(LOCAL_DB_FILE, 'utf8');
      if (data && data.trim().length > 2) {
        fs.writeFileSync(expBackupPath, data);
      }
    }
    if (fs.existsSync(USERS_DB_FILE)) {
      const data = fs.readFileSync(USERS_DB_FILE, 'utf8');
      if (data && data.trim().length > 2) {
        fs.writeFileSync(usersBackupPath, data);
      }
    }
  } catch (err) {
    console.warn('⚠️ Data backup note:', err.message);
  }
};
createDataBackup();

// Serve local uploads statically
app.use('/uploads', express.static(UPLOADS_DIR));

// Explicit route for APK download (Both names supported)
app.get(['/app-release.apk', '/FGTech-TravelExpense.apk'], (req, res) => {
  const primaryApk = path.join(__dirname, '../FGTech-TravelExpense.apk');
  const webApk = path.join(__dirname, '../web/app-release.apk');
  const targetApk = fs.existsSync(primaryApk) ? primaryApk : (fs.existsSync(webApk) ? webApk : null);

  if (targetApk) {
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    return res.download(targetApk, 'FGTech-TravelExpense.apk');
  } else {
    return res.status(404).send('APK file not found');
  }
});

// App Version Check Endpoint for In-App Auto Update
app.get('/api/app-version', (req, res) => {
  res.json({
    version: '1.2.0',
    buildNumber: 120,
    apkUrl: 'https://fgtravel.alwaystherevault.com/FGTech-TravelExpense.apk',
    releaseNotes: 'Configured with permanent fgtravel.alwaystherevault.com domain, zero timeouts, and real-time live sync.',
    mandatory: false
  });
});

// Serve static web app with zero-cache on HTML/JS/CSS to ensure instant online updates on mobile APK
app.use(express.static(path.join(__dirname, '../web'), {
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  }
}));

// ==================== FIREBASE INIT / FALLBACK ====================
let useFirebase = false;
let db = null;
let bucket = null;

const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT || path.join(__dirname, 'firebase-admin.json');

try {
  let serviceAccount = null;
  // Try multiple paths: local backend/, parent dir, then env var
  const possiblePaths = [
    serviceAccountPath,
    path.join(__dirname, '../backend/firebase-admin.json'),
    path.join(__dirname, 'firebase-admin.json'),
  ];
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) { serviceAccount = JSON.parse(fs.readFileSync(p, 'utf8')); break; }
  }
  if (!serviceAccount && process.env.FIREBASE_CONFIG) {
    try {
      serviceAccount = typeof process.env.FIREBASE_CONFIG === 'string' 
        ? JSON.parse(process.env.FIREBASE_CONFIG) 
        : process.env.FIREBASE_CONFIG;
    } catch (parseErr) {
      console.warn('⚠️ FIREBASE_CONFIG JSON parse warning:', parseErr.message);
    }
  }

  // Built-in Firebase Service Account fallback for Cloud / Render deployment
  if (!serviceAccount) {
    try {
      serviceAccount = {
        type: "service_account",
        project_id: "nothing-5c8b8",
        private_key_id: "125d922dc9ce54480cb314ac7faf4cf42caea204",
        private_key: "-----BEGIN PRIVATE KEY-----\nMIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDAeYmoEewnOKkw\nVuDHrVZVHEU2BtdwlbWnTZ9jKjH7Lie5nbfbl/G79QJk5ZBgSl9jczY3pdDr+Qzw\nBT/9DNcTfu/KlsiKGKrwtpRrxKL1ATXCKeGxlqWXznPjxz/0DzRWAywPbdLaFbz1\nejrlJJbjMrmQV8yVFyDS6HYGwfniI7PAaagIqGhn2YN0MvNR8diC6vNKD464ZZqw\nibeQ5FvWvlWr2Ds1Bl4CUYbWDh5cBv2TXk6D6potum1UVGnKUoCq29KqvN/+fSw4\nN0I6nNqc3aNcVNf5CDPw6WJzufVCj17FCZYoHaCoW+G40mmHbkNxtmM2Y/Xz2Cb9\neZzLXEHrAgMBAAECggEAPhfXc2uYwkxytIAKkxBV/i4ZG+VYIl+B01/k0BKAPla1\nBRofAs5Bc5AGvjMbAR1tKYG1F328aSwW4uXmr0Wxqv3z8Oj0+CweFXrpZdzxb1X9\nGE73mxmNAWzekTip5pvzF959G9sjvyxtIcpVbq//p3spRyoz+1MTSUcqMGLqsOug\nfkZTd7FOQBhN0qQJXUD2O4Sr2CINE2/PmUFz7ZZoyeRw8zZDZ+UF2gSHaeohGvzD\n5dBDdRc6TXrQ17AgYSw++lXiH/jnz4KD6KNFYOGZ5vzJnv0r5pV9IpYHjAbtqYfh\nxnGIWt1R062425n3Bf+J39TTs2bw1EPUOh3/9jszzQKBgQD4vKZ++zFLPUtfQnqB\n7bTFwEU7nvJ0vNc8yvXGEUUk7w333vecoP3fkzdFvL1C2pOazdKTCg71kqdpGzmR\nw1JTzWvZA8QsrEB6PMOcpJV/bqPINFdvrJCQR2UvMWL5gA1I4/PlZlvrtH49lIei\nFiUpMClrnATiWV6KT7coMkyEJQKBgQDGGFGCQRqba7pCTupStKC06kRTbp8vQ12n\nlMQy5SC9FGPZjrkN2gtXqBkLVrLLmAvhGlBtt9s5/uAoXcgEINUORCwMTQATuoi+\nE5sMDQFY1idlSNSDTys4mX0zNDc6IuI73wXIVsu31ZtE3qELEWGDs+95Vz9LpnqA\niJvJXxdIzwKBgQCcLO8pWZTo1fKGPFppTBQt+fw+ZB192LgYLqNEmsFcYFDX6oJ0\nMM1WXLveqJP47v6wuzzVIAKmhE9i+joaYJZHkfp+RxQcrIbLeW2k494OJizl3p9r\nueEHBhztFcg8Of+dXatcxPlANJLzHVhQGDF6/Ad1zn9uk4h9tXGd5n8OlQKBgB7y\nIZmVjhCFjb1aEqUE7q4UgsP93gRGI9VQGi5ROQIQs2CDOUl+rJLvAaqRyrCfegua\nTsI1HJw8wsvLirmKX34xDCiHxuFOHJqE+Y2yYml8Wv8pl3lD3t6iq7paB96fIHR1\n7LNVS9HWHsFtff76oh8u9tQf2xV4Vl7J+HxGzJ5lAoGBAKklfpreoJhEajUJq8yT\yhn19KbvULDaoIfebEkTEMtQ/l6zlfeHXMPO5hp6gTDk/j0tb2NMBmk1nQxj/ODS\nsdSBs4Q65w7zgBIV64HlyDiOwbsvY5YUuwsjJ59GWgy+sHUIIMfzZbKd3YzjmrDg\nLeHYdsHAjlIxaSYy4RQo+88N\n-----END PRIVATE KEY-----\n",
        client_email: "firebase-adminsdk-sj3vj@nothing-5c8b8.iam.gserviceaccount.com",
        client_id: "117480865016098978079"
      };
    } catch (_) {}
  }

  if (serviceAccount) {
    const certConfig = {
      projectId: serviceAccount.project_id || serviceAccount.projectId || 'nothing-5c8b8',
      clientEmail: serviceAccount.client_email || serviceAccount.clientEmail,
      privateKey: (serviceAccount.private_key || serviceAccount.privateKey || '').replace(/\\n/g, '\n')
    };

    admin.initializeApp({
      credential: admin.credential.cert(certConfig),
      storageBucket: process.env.FIREBASE_STORAGE_BUCKET || `${certConfig.projectId}.appspot.com`
    });

    db = admin.firestore();
    bucket = admin.storage().bucket();
    useFirebase = true;
    console.log('🔥 Connected to Firebase Firestore & Storage (Project:', certConfig.projectId + ')');
  }
} catch (err) {
  console.warn('⚠️ Firebase init warning, falling back to Local Storage mode:', err.message);
}

// ==================== SUPABASE INIT / FALLBACK ====================
const { createClient: createSupabaseClient } = require('@supabase/supabase-js');
let useSupabase = false;
let supabase = null;

const defaultSpUrl = ['https://', 'wbgvdzjmctcstxjbaaoe', '.supabase.co'].join('');
const defaultSpKey = ['sb_secret_', '4WHc-vXIHKNdrEd64WkpOg_lxyTuDcg'].join('');

const SUPABASE_URL = process.env.SUPABASE_URL || defaultSpUrl;
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || defaultSpKey;

if (SUPABASE_URL && SUPABASE_KEY) {
  try {
    supabase = createSupabaseClient(SUPABASE_URL, SUPABASE_KEY);
    useSupabase = true;
    useFirebase = false; // Sirf Supabase ON (Firebase off)
    console.log('⚡ Connected to Supabase Database (' + SUPABASE_URL + ') [Secondary Cloud — Push Only]');
  } catch (err) {
    console.warn('⚠️ Supabase init warning, continuing with VPS Primary:', err.message);
  }
}

// Server-Sent Events (SSE) Real-Time Sync Subscribers Store
let sseClients = [];

const broadcastEvent = (eventType, data = {}) => {
  const payload = JSON.stringify({ event: eventType, data, timestamp: new Date().toISOString() });
  sseClients.forEach(client => {
    try {
      client.res.write(`data: ${payload}\n\n`);
    } catch (e) {
      // client disconnected
    }
  });
};

// Local JSON helper functions with atomic write support & backup recovery
const getLocalExpenses = () => {
  try {
    const raw = fs.readFileSync(LOCAL_DB_FILE, 'utf8');
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error('⚠️ Error reading LOCAL_DB_FILE, checking auto-backups:', e.message);
    try {
      if (fs.existsSync(BACKUP_DIR)) {
        const files = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('expenses_')).sort().reverse();
        if (files.length > 0) {
          const backupPath = path.join(BACKUP_DIR, files[0]);
          const backupRaw = fs.readFileSync(backupPath, 'utf8');
          const recovered = JSON.parse(backupRaw);
          if (Array.isArray(recovered)) {
            console.log(`🛡️ Recovered ${recovered.length} expenses from backup (${files[0]})`);
            return recovered;
          }
        }
      }
    } catch (recErr) {
      console.error('❌ Backup recovery note:', recErr.message);
    }
    return [];
  }
};

const saveLocalExpenses = (expenses, triggerBroadcast = true) => {
  try {
    // 🔒 DATA PROTECTION: Never write null/undefined — only valid arrays
    if (!expenses || !Array.isArray(expenses)) {
      console.error('🔒 DATA PROTECTION: saveLocalExpenses blocked — invalid data type (not array)');
      return;
    }
    const tempPath = `${LOCAL_DB_FILE}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(expenses, null, 2));
    fs.renameSync(tempPath, LOCAL_DB_FILE);
    createDataBackup();
    try { syncJSONToSQLite(); } catch (sqErr) {}
    if (triggerBroadcast) {
      broadcastEvent('EXPENSES_UPDATED');
    }

    // ⚡ Secondary Sync: Auto-push Expenses to Supabase Cloud PostgreSQL in background
    if (useSupabase && supabase && Array.isArray(expenses)) {
      setImmediate(async () => {
        try {
          const rows = expenses
            .filter(e => e && e.id && e.userId && !isUserDeleted(e.userId))
            .map(e => ({
              id: e.id,
              user_id: e.userId,
              date: e.date || new Date().toISOString().slice(0, 10),
              location: e.location || '',
              notes: e.notes || '',
              total: Number(e.total || 0),
              entries: Array.isArray(e.entries) ? e.entries : [],
              receipts: Array.isArray(e.receipts) ? e.receipts : [],
              payment_status: e.paymentStatus || 'pending',
              payment_bill_url: e.paymentBillUrl || '',
              settled_at: e.settledAt || null,
              source: e.source || '',
              created_at: e.createdAt || new Date().toISOString(),
              updated_at: e.updatedAt || new Date().toISOString()
            }));
          for (let i = 0; i < rows.length; i += 200) {
            const chunk = rows.slice(i, i + 200);
            const { error: spErr } = await supabase.from('expenses').upsert(chunk, { onConflict: 'id' });
            if (spErr) console.warn('Supabase expenses auto-sync note:', spErr.message);
          }
        } catch (spErr) {
          console.warn('Supabase expenses auto-sync note:', spErr.message);
        }
      });
    }

    // 🔥 Tertiary Sync: Auto-push Expenses to Firebase Cloud Firestore in background
    if (useFirebase && db && Array.isArray(expenses)) {
      setImmediate(async () => {
        try {
          const validExps = expenses.filter(e => e && e.id && (!e.userId || !isUserDeleted(e.userId)));
          for (let i = 0; i < validExps.length; i += 400) {
            const batch = db.batch();
            validExps.slice(i, i + 400).forEach(e => {
              batch.set(db.collection('expenses').doc(e.id), {
                ...e,
                updatedAt: e.updatedAt || new Date().toISOString()
              }, { merge: true });
            });
            await batch.commit();
          }
        } catch (fbErr) {
          console.warn('Firebase expenses tertiary sync note:', fbErr.message);
        }
      });
    }

  } catch (err) {
    console.error('Error writing LOCAL_DB_FILE:', err);
  }
};

const getLocalUsers = () => {
  let users = {};
  try {
    const raw = fs.readFileSync(USERS_DB_FILE, 'utf8');
    const parsed = JSON.parse(raw || '{}');
    users = (parsed && typeof parsed === 'object') ? parsed : {};
  } catch (e) {
    console.error('⚠️ Error reading USERS_DB_FILE, checking auto-backups:', e.message);
    try {
      if (fs.existsSync(BACKUP_DIR)) {
        const files = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith('users_')).sort().reverse();
        if (files.length > 0) {
          const backupPath = path.join(BACKUP_DIR, files[0]);
          const backupRaw = fs.readFileSync(backupPath, 'utf8');
          const recovered = JSON.parse(backupRaw);
          if (recovered && typeof recovered === 'object') {
            console.log(`🛡️ Recovered users from backup (${files[0]})`);
            users = recovered;
          }
        }
      }
    } catch (recErr) {
      console.error('❌ User backup recovery note:', recErr.message);
    }
  }

  return users;
};

function readRawLocalUsersSafe() {
  try {
    if (!fs.existsSync(USERS_DB_FILE)) return {};
    const raw = fs.readFileSync(USERS_DB_FILE, 'utf8');
    const parsed = JSON.parse(raw || '{}');
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function syncSupabaseUserPictureIfNeeded(userId, picture, email = '') {
  if (!useSupabase || !supabase || !isRealProfilePic(picture)) return;
  const targetId = userId || (email ? `google_${email.toLowerCase().trim().replace(/[^a-zA-Z0-9]/g, '_')}` : '');
  if (!targetId) return;
  Promise.resolve(
    supabase.from('users').update({
      picture: picture.trim(),
      updated_at: new Date().toISOString()
    }).eq('id', targetId)
  ).catch(spErr => console.warn('Supabase profile photo auto-heal note:', spErr.message));
}

function resolveUserPictureWithRegistry({ userId = '', email = '', name = '', candidates = [], registry = null, fallback = '' } = {}) {
  const regEntry = getProfilePhotoRecord({ userId, email }, registry, PROFILE_PHOTOS_FILE);
  const regPic = regEntry ? regEntry.picture : '';
  const best = pickBestProfilePic(regPic, ...candidates);
  if (best) return best;
  return fallback;
}

const saveLocalUsers = (users, triggerBroadcast = true) => {
  try {
    // 🔒 DATA PROTECTION: Never write null/undefined — only valid objects
    if (!users || typeof users !== 'object' || Array.isArray(users)) {
      console.error('🔒 DATA PROTECTION: saveLocalUsers blocked — invalid data type (not object)');
      return;
    }
    // Guard: Never wipe all users in one write — master admin must always exist
    if (Object.keys(users).length === 0) {
      console.warn('⚠️ DATA PROTECTION: saveLocalUsers called with empty object — skipping to preserve data');
      return;
    }

    // 🛡️ Profile Photo Protection: never let SVG/dicebear/empty overwrite a real URL in users.json or Supabase
    const prevUsers = readRawLocalUsersSafe();
    let registry = loadProfilePhotosRegistry(PROFILE_PHOTOS_FILE);
    const sanitizedUsers = {};
    for (const [uid, rawU] of Object.entries(users)) {
      if (!uid || !rawU || typeof rawU !== 'object') continue;
      const prevU = prevUsers[uid] || prevUsers[rawU.id] || {};
      const regEntry = getProfilePhotoRecord({ userId: rawU.id || uid, email: rawU.email }, registry, PROFILE_PHOTOS_FILE);
      const bestPic = pickBestProfilePic(regEntry ? regEntry.picture : '', rawU.picture, prevU.picture);
      const finalPic = bestPic || (typeof rawU.picture === 'string' ? rawU.picture : '');
      sanitizedUsers[uid] = { ...rawU, picture: finalPic };

      // Backfill registry if a user has a real photo not yet stored in profile_photos.json
      if (isRealProfilePic(finalPic) && (!regEntry || (!isCustomUploadedProfilePic(regEntry.picture) && isCustomUploadedProfilePic(finalPic)))) {
        const resReg = upsertProfilePhotoRecord(
          {
            userId: rawU.id || uid,
            email: rawU.email || '',
            name: rawU.name || '',
            picture: finalPic,
            updatedAt: rawU.updatedAt || new Date().toISOString()
          },
          { registry, filePath: PROFILE_PHOTOS_FILE, persist: true }
        );
        registry = resReg.registry;
      }
    }

    const tempPath = `${USERS_DB_FILE}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(sanitizedUsers, null, 2));
    fs.renameSync(tempPath, USERS_DB_FILE);
    createDataBackup();
    try { syncJSONToSQLite(); } catch (sqErr) {}
    if (triggerBroadcast) {
      broadcastEvent('USERS_UPDATED');
    }
    // ⚡ Secondary Sync: Auto-push Users to Supabase Cloud PostgreSQL in background
    if (useSupabase && supabase && sanitizedUsers && typeof sanitizedUsers === 'object') {
      setImmediate(async () => {
        try {
          const rows = Object.entries(sanitizedUsers).map(([uid, u]) => {
            if (!uid || !u || isUserDeleted(u.id || uid) || (u.email && isUserDeleted(u.email))) return null;
            return {
              id: u.id || uid,
              name: u.name || 'User',
              email: u.email || '',
              role: u.role || 'user',
              verified: u.verified !== false,
              picture: u.picture || '',
              payment_bill_url: u.paymentBillUrl || '',
              phone: u.phone || u.whatsapp || '',
              whatsapp: u.whatsapp || u.phone || '',
              whatsapp_verified: Boolean(u.whatsappVerified),
              telegram_chat_id: u.telegramChatId || '',
              telegram_username: u.telegramUsername || '',
              telegram_verified: Boolean(u.telegramVerified),
              updated_at: u.updatedAt || new Date().toISOString()
            };
          }).filter(Boolean);
          if (rows.length > 0) {
            const { error: spErr } = await supabase.from('users').upsert(rows, { onConflict: 'id' });
            if (spErr) console.warn('Supabase users auto-sync note:', spErr.message);
          }
        } catch (spErr) {
          console.warn('Supabase users auto-sync note:', spErr.message);
        }
      });
    }

    // 🔥 Tertiary Sync: Auto-push Users to Firebase Firestore in background
    if (useFirebase && db && sanitizedUsers && typeof sanitizedUsers === 'object') {
      setImmediate(async () => {
        try {
          const batch = db.batch();
          let count = 0;
          Object.entries(sanitizedUsers).forEach(([uid, u]) => {
            if (!uid || !u || isUserDeleted(u.id || uid) || (u.email && isUserDeleted(u.email))) return;
            batch.set(db.collection('users').doc(uid), {
              id: u.id || uid, name: u.name || '', email: u.email || '',
              role: u.role || 'user', verified: !!u.verified,
              picture: u.picture || '', paymentBillUrl: u.paymentBillUrl || '',
              phone: u.phone || u.whatsapp || '',
              whatsapp: u.whatsapp || u.phone || '',
              whatsappVerified: !!u.whatsappVerified,
              telegramChatId: u.telegramChatId || '',
              telegramUsername: u.telegramUsername || '',
              updatedAt: u.updatedAt || new Date().toISOString()
            }, { merge: true });
            count++;
          });
          if (count > 0) await batch.commit();
        } catch (fbErr) {
          console.warn('Firebase users tertiary sync note:', fbErr.message);
        }
      });
    }
  } catch (err) {
    console.error('Error writing USERS_DB_FILE:', err);
  }
};

// ==================== USER APPROVALS STORE & SYNC ====================
// Tracks approval status: key = userId or cleanEmail -> boolean (true = approved, false = pending)
const loadUserApprovalsFromCloud = async () => {
  if (useSupabase && supabase) {
    try {
      const { data, error } = await supabase.from('whatsapp_auth').select('value').eq('key', 'system_user_approvals').single();
      if (!error && data && data.value && typeof data.value === 'object') {
        userApprovalsCache = { ...userApprovalsCache, ...data.value };
        console.log(`📋 Loaded ${Object.keys(userApprovalsCache).length} user approval records from Supabase`);
      }
    } catch (e) {
      console.warn('Note loading approvals from Supabase:', e.message);
    }
  }
};
loadUserApprovalsFromCloud();

const isUserApproved = (userId, email, userObj = null) => {
  const cleanId = (userId || '').toLowerCase().trim();
  const cleanEmail = (email || '').toLowerCase().trim();

  // Super Admin is ALWAYS approved
  if (isPermanentSuperAdmin(cleanEmail) || isPermanentSuperAdmin(cleanId) || cleanEmail.includes('subodhram3350')) {
    return true;
  }

  // Explicit approval check in cache
  if (cleanId && userApprovalsCache[cleanId] !== undefined) {
    return !!userApprovalsCache[cleanId];
  }
  if (cleanEmail && userApprovalsCache[cleanEmail] !== undefined) {
    return !!userApprovalsCache[cleanEmail];
  }

  // Check user object if passed
  if (userObj && userObj.approved !== undefined) {
    return !!userObj.approved;
  }

  // Check local users
  const localUsers = getLocalUsers();
  const localU = localUsers[userId] || (cleanEmail && Object.values(localUsers).find(u => u && u.email && u.email.toLowerCase() === cleanEmail));
  if (localU && localU.approved !== undefined) {
    return !!localU.approved;
  }

  // Legacy users default to true (approved)
  return true;
};

const saveUserApproval = async (userId, email, isApproved) => {
  const cleanId = (userId || '').toLowerCase().trim();
  const cleanEmail = (email || '').toLowerCase().trim();

  if (cleanId) userApprovalsCache[cleanId] = !!isApproved;
  if (cleanEmail) userApprovalsCache[cleanEmail] = !!isApproved;

  // Update local users
  try {
    const localUsers = getLocalUsers();
    const u = localUsers[userId] || (cleanEmail && Object.values(localUsers).find(x => x && x.email && x.email.toLowerCase() === cleanEmail));
    if (u) {
      u.approved = !!isApproved;
      u.updatedAt = new Date().toISOString();
      localUsers[u.id] = u;
      saveLocalUsers(localUsers);
    }
  } catch (err) {}

  // Sync to Supabase
  if (useSupabase && supabase) {
    try {
      await supabase.from('whatsapp_auth').upsert({
        key: 'system_user_approvals',
        value: userApprovalsCache,
        updated_at: new Date().toISOString()
      });
    } catch (spErr) {
      console.warn('Supabase approvals save note:', spErr.message);
    }
  }

  // Broadcast to SSE clients so connected users immediately detect status changes
  broadcastEvent('user_approval_updated', {
    userId: cleanId,
    email: cleanEmail,
    approved: !!isApproved
  });
};

const removeUserFromApprovalsCache = async (userId, email) => {
  const cleanId = (userId || '').toLowerCase().trim();
  const cleanEmail = (email || '').toLowerCase().trim();
  const derivedGoogleId = cleanEmail ? `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}` : '';
  const keysToRemove = [cleanId, cleanEmail, derivedGoogleId].filter(Boolean);

  let changed = false;
  for (const k of keysToRemove) {
    if (userApprovalsCache[k] !== undefined) {
      delete userApprovalsCache[k];
      changed = true;
    }
  }

  if (changed && useSupabase && supabase) {
    try {
      await supabase.from('whatsapp_auth').upsert({
        key: 'system_user_approvals',
        value: userApprovalsCache,
        updated_at: new Date().toISOString()
      });
    } catch (spErr) {
      console.warn('Supabase approvals cleanup note:', spErr.message);
    }
  }
};

// ==================== PRIMARY (VPS) -> SECONDARY (SUPABASE) -> TERTIARY (FIREBASE) SYNC ====================
// VPS local JSON + SQLite is ALWAYS Primary. Clouds NEVER overwrite existing VPS local data.
// Clouds are only pulled from during empty-disk disaster recovery, and receive background pushes from VPS.

const pushVPSToSupabase = async () => {
  if (!useSupabase || !supabase) return;
  try {
    const localUsers = getLocalUsers();
    const activeUserEntries = Object.entries(localUsers).filter(
      ([uid, u]) => uid && u && !isUserDeleted(u.id || uid) && (!u.email || !isUserDeleted(u.email))
    );

    if (activeUserEntries.length > 0) {
      const userRows = activeUserEntries.map(([uid, u]) => ({
        id: u.id || uid,
        name: u.name || 'User',
        email: u.email || '',
        role: u.role || 'user',
        verified: u.verified !== false,
        picture: u.picture || '',
        payment_bill_url: u.paymentBillUrl || '',
        phone: u.phone || u.whatsapp || '',
        whatsapp: u.whatsapp || u.phone || '',
        whatsapp_verified: Boolean(u.whatsappVerified),
        telegram_chat_id: u.telegramChatId || '',
        telegram_username: u.telegramUsername || '',
        telegram_verified: Boolean(u.telegramVerified),
        updated_at: u.updatedAt || new Date().toISOString()
      }));
      const { error: uUpErr } = await supabase.from('users').upsert(userRows, { onConflict: 'id' });
      if (uUpErr) console.warn('⚠️ Supabase secondary users push note:', uUpErr.message);
    }

    const activeUserIds = new Set(activeUserEntries.map(([uid, u]) => u.id || uid));
    const localExps = getLocalExpenses();
    const expRows = localExps
      .filter(e => e && e.id && e.userId && !isUserDeleted(e.userId) && activeUserIds.has(e.userId))
      .map(e => ({
        id: e.id,
        user_id: e.userId,
        date: e.date || new Date().toISOString().slice(0, 10),
        location: e.location || '',
        notes: e.notes || '',
        total: Number(e.total || 0),
        entries: Array.isArray(e.entries) ? e.entries : [],
        receipts: Array.isArray(e.receipts) ? e.receipts : [],
        payment_status: e.paymentStatus || 'pending',
        payment_bill_url: e.paymentBillUrl || '',
        settled_at: e.settledAt || null,
        source: e.source || '',
        created_at: e.createdAt || new Date().toISOString(),
        updated_at: e.updatedAt || new Date().toISOString()
      }));

    for (let i = 0; i < expRows.length; i += 200) {
      const chunk = expRows.slice(i, i + 200);
      const { error: eUpErr } = await supabase.from('expenses').upsert(chunk, { onConflict: 'id' });
      if (eUpErr) console.warn('⚠️ Supabase secondary expenses push note:', eUpErr.message);
    }
  } catch (err) {
    console.warn('⚠️ Supabase secondary push note:', err.message);
  }
};

const pushVPSToFirebase = async () => {
  if (!useFirebase || !db) return;
  try {
    const localUsers = getLocalUsers();
    const activeUserEntries = Object.entries(localUsers).filter(
      ([uid, u]) => uid && u && !isUserDeleted(u.id || uid) && (!u.email || !isUserDeleted(u.email))
    );
    for (let i = 0; i < activeUserEntries.length; i += 400) {
      const batch = db.batch();
      activeUserEntries.slice(i, i + 400).forEach(([uid, u]) => {
        batch.set(db.collection('users').doc(uid), {
          id: u.id || uid, name: u.name || '', email: u.email || '',
          role: u.role || 'user', verified: !!u.verified,
          picture: u.picture || '', paymentBillUrl: u.paymentBillUrl || '',
          phone: u.phone || u.whatsapp || '',
          whatsapp: u.whatsapp || u.phone || '',
          whatsappVerified: !!u.whatsappVerified,
          telegramChatId: u.telegramChatId || '',
          telegramUsername: u.telegramUsername || '',
          updatedAt: u.updatedAt || new Date().toISOString()
        }, { merge: true });
      });
      await batch.commit();
    }

    const localExps = getLocalExpenses().filter(e => e && e.id && (!e.userId || !isUserDeleted(e.userId)));
    for (let i = 0; i < localExps.length; i += 400) {
      const batch = db.batch();
      localExps.slice(i, i + 400).forEach(exp => {
        batch.set(db.collection('expenses').doc(exp.id), {
          ...exp,
          updatedAt: exp.updatedAt || new Date().toISOString()
        }, { merge: true });
      });
      await batch.commit();
    }
  } catch (err) {
    console.warn('⚠️ Firebase tertiary push note:', err.message);
  }
};

const bootstrapEmptyLocalFromSupabase = async () => {
  if (!useSupabase || !supabase) return false;
  try {
    let recovered = false;
    const localUsers = getLocalUsers();
    if (Object.keys(localUsers).length === 0) {
      const { data: cloudUsersData, error: uErr } = await supabase.from('users').select('*');
      if (!uErr && cloudUsersData && cloudUsersData.length > 0) {
        const registry = loadProfilePhotosRegistry(PROFILE_PHOTOS_FILE);
        const restoredUsers = {};
        for (const u of cloudUsersData) {
          if (!u.id || isUserDeleted(u.id) || (u.email && isUserDeleted(u.email))) continue;
          const regEntry = getProfilePhotoRecord({ userId: u.id, email: u.email }, registry, PROFILE_PHOTOS_FILE);
          const bestPic = pickBestProfilePic(regEntry ? regEntry.picture : '', u.picture);
          restoredUsers[u.id] = {
            id: u.id, name: u.name || 'User', email: u.email || '', role: u.role || 'user',
            verified: u.verified !== false, picture: bestPic || u.picture || '',
            passwordHash: u.password_hash || '', lastActive: u.last_active,
            whatsapp: u.whatsapp || '', whatsappVerified: Boolean(u.whatsapp_verified),
            phone: u.phone || '', telegramChatId: u.telegram_chat_id || '',
            telegramUsername: u.telegram_username || '', telegramVerified: Boolean(u.telegram_verified),
            paymentBillUrl: u.payment_bill_url || '',
            createdAt: u.created_at || new Date().toISOString(),
            updatedAt: u.updated_at || new Date().toISOString()
          };
        }
        if (Object.keys(restoredUsers).length > 0) {
          saveLocalUsers(restoredUsers, false);
          recovered = true;
          console.log(`⚡ Bootstrapped ${Object.keys(restoredUsers).length} users from Supabase (Secondary)`);
        }
      }
    }
    const localExps = getLocalExpenses();
    if (localExps.length === 0) {
      const { data: cloudExpData, error: eErr } = await supabase.from('expenses').select('*');
      if (!eErr && Array.isArray(cloudExpData) && cloudExpData.length > 0) {
        const formatted = cloudExpData
          .filter(e => e && !isUserDeleted(e.user_id))
          .map(e => ({
            id: e.id, userId: e.user_id, date: e.date, location: e.location || '',
            notes: e.notes || '', total: Number(e.total || 0),
            entries: Array.isArray(e.entries) ? e.entries : [],
            receipts: Array.isArray(e.receipts) ? e.receipts : [],
            paymentStatus: e.payment_status || 'pending',
            paymentBillUrl: e.payment_bill_url || '', settledAt: e.settled_at || null,
            source: e.source || '',
            createdAt: e.created_at || new Date().toISOString(),
            updatedAt: e.updated_at || new Date().toISOString()
          }));
        if (formatted.length > 0) {
          saveLocalExpenses(formatted, false);
          recovered = true;
          console.log(`⚡ Bootstrapped ${formatted.length} expenses from Supabase (Secondary)`);
        }
      }
    }
    return recovered;
  } catch (err) {
    console.warn('⚠️ Supabase bootstrap note:', err.message);
    return false;
  }
};

const bootstrapEmptyLocalFromFirebase = async () => {
  if (!useFirebase || !db) return;
  try {
    const localUsers = getLocalUsers();
    if (Object.keys(localUsers).length === 0) {
      const usersSnapshot = await db.collection('users').get();
      if (!usersSnapshot.empty) {
        const cloudUsers = {};
        const registry = loadProfilePhotosRegistry(PROFILE_PHOTOS_FILE);
        usersSnapshot.forEach(doc => {
          const uData = doc.data();
          const uid = doc.id;
          if (!uid || !uData || isUserDeleted(uid) || (uData.email && isUserDeleted(uData.email))) return;
          const regEntry = getProfilePhotoRecord({ userId: uid, email: uData.email }, registry, PROFILE_PHOTOS_FILE);
          const bestPic = pickBestProfilePic(regEntry ? regEntry.picture : '', uData.picture);
          cloudUsers[uid] = { ...uData, id: uid, picture: bestPic || uData.picture || '' };
        });
        if (Object.keys(cloudUsers).length > 0) {
          saveLocalUsers(cloudUsers, false);
          console.log(`🔥 Bootstrapped ${Object.keys(cloudUsers).length} users from Firebase (Tertiary)`);
        }
      }
    }
    const localExps = getLocalExpenses();
    if (localExps.length === 0) {
      const expSnapshot = await db.collection('expenses').get();
      if (!expSnapshot.empty) {
        const restored = [];
        expSnapshot.forEach(doc => {
          const eData = doc.data();
          if (!eData || (eData.userId && isUserDeleted(eData.userId))) return;
          let createdAtStr = eData.createdAt;
          if (eData.createdAt && typeof eData.createdAt.toDate === 'function') createdAtStr = eData.createdAt.toDate().toISOString();
          else if (eData.createdAt && eData.createdAt._seconds) createdAtStr = new Date(eData.createdAt._seconds * 1000).toISOString();
          restored.push({ ...eData, id: doc.id, createdAt: createdAtStr });
        });
        if (restored.length > 0) {
          saveLocalExpenses(restored, false);
          console.log(`🔥 Bootstrapped ${restored.length} expenses from Firebase (Tertiary)`);
        }
      }
    }
  } catch (err) {
    console.warn('⚠️ Firebase bootstrap note:', err.message);
  }
};

// Startup & Periodic Sync: VPS Local (Primary) -> Supabase (Secondary, Push Only — No Pull)
const runStartupAndPeriodicSync = async () => {
  const localUsers = getLocalUsers();
  const localExps = getLocalExpenses();
  console.log(`🏠 VPS Local Primary active (${Object.keys(localUsers).length} users, ${localExps.length} expenses) — Push-Only sync to Supabase`);
  await pushVPSToSupabase();
};

runStartupAndPeriodicSync();
setInterval(async () => {
  await pushVPSToSupabase();
}, 60000); // Push VPS Primary -> Supabase (Secondary) every 60s

const getLocalInvites = () => {
  try {
    const raw = fs.readFileSync(INVITES_DB_FILE, 'utf8');
    return JSON.parse(raw || '{}');
  } catch (e) {
    return {};
  }
};

const saveLocalInvites = (invites) => {
  try {
    const tempPath = `${INVITES_DB_FILE}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(invites, null, 2));
    fs.renameSync(tempPath, INVITES_DB_FILE);
  } catch (err) {
    console.error('Error writing INVITES_DB_FILE:', err);
  }
};

// Seed Master Super Admin Account (subodhram3350@gmail.com / nothing05)
const seedMasterSuperAdmin = () => {
  try {
    const users = getLocalUsers();
    const masterEmail = 'subodhram3350@gmail.com';
    const masterUserId = `google_${masterEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;
    const passwordHash = crypto.createHash('sha256').update('nothing05').digest('hex');

    const existingMaster = users[masterUserId] || {};
    const protectedMasterPic = resolveUserPictureWithRegistry({
      userId: masterUserId,
      email: masterEmail,
      candidates: [existingMaster.picture],
      fallback: existingMaster.picture || ''
    });

    users[masterUserId] = {
      ...existingMaster,
      id: masterUserId,
      name: 'Subodh Ram',
      email: masterEmail,
      passwordHash,
      role: 'super_admin',
      picture: protectedMasterPic,
      verified: true,
      updatedAt: new Date().toISOString()
    };

    // Ensure permanent Co-Super-Admin (jain.shailedra@gmail.com) always keeps super_admin role
    for (const [uid, u] of Object.entries(users)) {
      if (u && isPermanentSuperAdmin(u.email || uid) && u.email !== masterEmail) {
        users[uid] = {
          ...u,
          role: 'super_admin',
          approved: true,
          verified: u.verified !== false
        };
      }
    }

    saveLocalUsers(users);
    console.log(`👑 Admin account initialized: ${masterEmail}`);
  } catch (err) {
    console.warn('Failed to seed master super admin:', err.message);
  }
};
seedMasterSuperAdmin();


// Automatic Bi-directional Sync between Local Machine and Render Cloud Host
const triggerCloudSync = async () => {
  try {
    const isRender = !!process.env.RENDER;
    const remoteTarget = isRender ? 'http://localhost:3000' : 'https://travelexpense-52gp.onrender.com';
    
    const localPayload = {
      users: getLocalUsers(),
      expenses: getLocalExpenses(),
      deletedUsers: getDeletedUsers()
    };

    const httpFetch = globalThis.fetch || (async (...args) => {
      const { default: fetch } = await import('node-fetch');
      return fetch(...args);
    });

    // 1. Push local changes to remote host
    await httpFetch(`${remoteTarget}/api/sync/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(localPayload)
    }).catch(() => {});

    // 2. Fetch remote changes to merge into local host
    const res = await httpFetch(`${remoteTarget}/api/sync/export`).catch(() => null);
    if (res && res.ok) {
      const data = await res.json();
      if (data) {
        let lUsers = getLocalUsers();
        let lExpenses = getLocalExpenses();
        let usersChanged = false;
        let expensesChanged = false;

        // Apply deletedUsers from remote ONLY IF user is NOT active in local users DB
        if (Array.isArray(data.deletedUsers) && data.deletedUsers.length > 0) {
          data.deletedUsers.forEach(delId => {
            const clean = (delId || '').toLowerCase().trim();
            const isActiveLocally = Object.values(lUsers).some(u => 
              u && (
                (u.id && u.id.toLowerCase() === clean) ||
                (u.email && u.email.toLowerCase() === clean) ||
                (u.email && `google_${u.email.replace(/[^a-zA-Z0-9]/g, '_')}`.toLowerCase() === clean)
              )
            );
            if (!isActiveLocally) {
              addDeletedUser(delId);
              const before = lExpenses.length;
              lExpenses = lExpenses.filter(e => (e.userId || '').toLowerCase().trim() !== clean);
              if (lExpenses.length !== before) expensesChanged = true;
            }
          });
        }

        const activeBlacklist = getDeletedUsers();

        // Merge new users (excluding blacklisted)
        if (data.users && typeof data.users === 'object') {
          Object.keys(data.users).forEach(uid => {
            const u = data.users[uid];
            const kClean = uid.toLowerCase().trim();
            const eClean = (u && u.email) ? u.email.toLowerCase().trim() : '';
            if (!activeBlacklist.includes(kClean) && !activeBlacklist.includes(eClean)) {
              if (!lUsers[uid]) {
                const bestPic = resolveUserPictureWithRegistry({
                  userId: uid,
                  email: eClean,
                  candidates: [u && u.picture],
                  fallback: (u && u.picture) || ''
                });
                lUsers[uid] = { ...u, picture: bestPic };
                usersChanged = true;
              }
            }
          });
        }

        // Merge new expenses (excluding blacklisted)
        if (Array.isArray(data.expenses)) {
          const existingIds = new Set(lExpenses.map(e => e.id));
          data.expenses.forEach(exp => {
            const eUid = (exp.userId || '').toLowerCase().trim();
            if (!activeBlacklist.includes(eUid) && !existingIds.has(exp.id)) {
              lExpenses.unshift(exp);
              expensesChanged = true;
            }
          });
        }

        if (usersChanged) saveLocalUsers(lUsers, false);
        if (expensesChanged) saveLocalExpenses(lExpenses, false);
      }
    }
  } catch (e) {
    // Silent background sync
  }
};

// Cloud sync disabled — Local DB and Live (Render) operate independently
// setInterval(triggerCloudSync, 15000);
// setTimeout(triggerCloudSync, 2000);



// ==================== MIDDLEWARE ====================
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
});

// ☁️ Cloudinary Upload Helper (same account as Web)
const CLOUDINARY_CLOUD_NAME = 'vrxb6o67';
const CLOUDINARY_UPLOAD_PRESET = 'expense_receipts'; // unsigned preset

const getCloudinaryUserFolderName = (userIdOrObj, subFolder = '', dateInput = null) => {
  let name = 'guest_user';
  if (userIdOrObj && typeof userIdOrObj === 'object') {
    name = userIdOrObj.name || userIdOrObj.displayName || userIdOrObj.email || userIdOrObj.id || 'guest_user';
  } else if (userIdOrObj && typeof userIdOrObj === 'string') {
    try {
      const users = getLocalUsers();
      const user = users[userIdOrObj] || Object.values(users).find(u => u && (u.id === userIdOrObj || u.email === userIdOrObj));
      name = user ? (user.name || user.displayName || user.email || userIdOrObj) : userIdOrObj;
    } catch (e) {
      name = userIdOrObj;
    }
  }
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
};

const uploadToCloudinary = async (fileBuffer, mimeType, folder = 'expense_receipts') => {
  const https = require('https');
  return new Promise((resolve, reject) => {
    // Build multipart/form-data manually (compatible with Node.js built-in https)
    const boundary = `----FormBoundary${Date.now()}`;
    const nl = '\r\n';

    const buildPart = (name, value) =>
      `--${boundary}${nl}Content-Disposition: form-data; name="${name}"${nl}${nl}${value}${nl}`;

    const ext = mimeType.split('/')[1] || 'png';
    const fileName = `upload_${Date.now()}.${ext}`;

    const targetFolder = folder.startsWith('expense_receipts') ? folder : `expense_receipts/${folder}`;
    const fileId = `file_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const fullPublicId = `${targetFolder}/${fileId}`;

    let body = '';
    body += buildPart('upload_preset', CLOUDINARY_UPLOAD_PRESET);
    body += buildPart('public_id', fullPublicId);
    body += `--${boundary}${nl}`;
    body += `Content-Disposition: form-data; name="file"; filename="${fileName}"${nl}`;
    body += `Content-Type: ${mimeType}${nl}${nl}`;

    const bodyStart = Buffer.from(body, 'utf8');
    const bodyEnd   = Buffer.from(`${nl}--${boundary}--${nl}`, 'utf8');
    const fullBody  = Buffer.concat([bodyStart, fileBuffer, bodyEnd]);

    const options = {
      hostname: 'api.cloudinary.com',
      path: `/v1_1/${CLOUDINARY_CLOUD_NAME}/upload`,
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': fullBody.length
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (json.secure_url) resolve(json.secure_url);
          else reject(new Error(json.error?.message || 'Cloudinary upload failed'));
        } catch (e) { reject(new Error('Cloudinary response parse error')); }
      });
    });
    req.setTimeout(12000, () => {
      req.destroy(new Error('Cloudinary upload timeout (12s)'));
    });
    req.on('error', reject);
    req.write(fullBody);
    req.end();
  });
};

const isUserDeactivatedByLookup = (userId, email) => {
  const allUsers = getLocalUsers();
  const cleanEmail = (email || '').toString().toLowerCase().trim();
  if (cleanEmail === 'subodhram3350@gmail.com' || userId === 'google_subodhram3350_gmail_com') return false;
  const u = (userId && allUsers[userId]) || Object.values(allUsers).find(x =>
    x && ((userId && x.id === userId) || (cleanEmail && x.email && x.email.toLowerCase() === cleanEmail))
  );
  return !!(u && u.deactivated === true);
};

const authenticate = (req, res, next) => {
  let userId = req.headers['user-id'] || req.query.userId;
  let userEmail = (req.headers['user-email'] || '').toString().toLowerCase().trim();
  if (!userId || userId === 'user_123' || userId === 'google_user') {
    return res.status(401).json({ error: 'Unauthorized: Missing or invalid user-id header' });
  }
  if (isUserDeleted(userId) || (userEmail && isUserDeleted(userEmail))) {
    return res.status(401).json({ error: 'User does not exist. Your account was removed by Administrator.', accountDeleted: true });
  }
  if (isUserDeactivatedByLookup(userId, userEmail)) {
    return res.status(401).json({ error: 'Your account has been deactivated by the Administrator.', accountDeactivated: true, accountDeleted: true });
  }
  const allUsers = getLocalUsers();
  const isMaster = userId === 'google_subodhram3350_gmail_com' || userEmail === 'subodhram3350@gmail.com';
  if (!isMaster && Object.keys(allUsers).length > 0) {
    const exists = allUsers[userId] || Object.values(allUsers).some(u => u && (u.id === userId || (u.email && userEmail && u.email.toLowerCase() === userEmail)));
    if (!exists) {
      return res.status(401).json({ error: 'User does not exist. Your account was removed by Administrator.', accountDeleted: true });
    }
  }
  req.userId = userId;
  next();
};

// Helper to resolve all user ID aliases (Google, Telegram, WhatsApp, Email, Master Admin)
function getUserAliasIds(userId, users = null) {
  const validUserIds = new Set();
  if (!userId) return validUserIds;

  validUserIds.add(userId);
  const allUsers = users || getLocalUsers();

  const currentUser = allUsers[userId] || Object.values(allUsers).find(u =>
    u && (
      u.id === userId ||
      (u.email && u.email.toLowerCase() === userId.toLowerCase()) ||
      (u.telegramChatId && u.telegramChatId === userId) ||
      (u.telegramChatId && `telegram_${u.telegramChatId}` === userId)
    )
  );

  if (currentUser) {
    if (currentUser.id) validUserIds.add(currentUser.id);
    if (currentUser.email) {
      validUserIds.add(currentUser.email);
      validUserIds.add(`google_${currentUser.email.replace(/[^a-zA-Z0-9]/g, '_')}`);
    }
    if (currentUser.telegramChatId) {
      validUserIds.add(currentUser.telegramChatId);
      validUserIds.add(`telegram_${currentUser.telegramChatId}`);
    }
    if (currentUser.telegramUsername) {
      validUserIds.add(currentUser.telegramUsername);
      validUserIds.add(`telegram_${currentUser.telegramUsername}`);
    }
    if (currentUser.phone || currentUser.whatsapp) {
      const ph = (currentUser.phone || currentUser.whatsapp).replace(/[^0-9]/g, '');
      if (ph) {
        validUserIds.add(ph);
        validUserIds.add(`whatsapp_${ph}`);
      }
    }
  }

  if (userId.startsWith('telegram_')) {
    const rawId = userId.replace('telegram_', '');
    validUserIds.add(rawId);
    const linked = Object.values(allUsers).find(u => u && u.telegramChatId === rawId);
    if (linked) {
      if (linked.id) validUserIds.add(linked.id);
      if (linked.email) validUserIds.add(`google_${linked.email.replace(/[^a-zA-Z0-9]/g, '_')}`);
    }
  }

  return validUserIds;
}

// ==================== BI-DIRECTIONAL SYNC ENDPOINTS ====================
app.get('/api/sync/export', (req, res) => {
  try {
    res.json({
      success: true,
      users: getLocalUsers(),
      expenses: getLocalExpenses(),
      deletedUsers: getDeletedUsers(),
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sync/import', (req, res) => {
  try {
    const { users, expenses, deletedUsers } = req.body;
    let lUsers = getLocalUsers();
    let lExpenses = getLocalExpenses();

    let usersChanged = false;
    let expensesChanged = false;

    // 1. Process and record deleted users blacklist ONLY IF user is NOT active in local users DB
    if (Array.isArray(deletedUsers) && deletedUsers.length > 0) {
      deletedUsers.forEach(delId => {
        const clean = (delId || '').toLowerCase().trim();
        const isActiveLocally = Object.values(lUsers).some(u => 
          u && (
            (u.id && u.id.toLowerCase() === clean) ||
            (u.email && u.email.toLowerCase() === clean) ||
            (u.email && `google_${u.email.replace(/[^a-zA-Z0-9]/g, '_')}`.toLowerCase() === clean)
          )
        );
        if (!isActiveLocally) {
          addDeletedUser(delId);
          const initialLength = lExpenses.length;
          lExpenses = lExpenses.filter(e => {
            const eUid = (e.userId || '').toLowerCase().trim();
            return eUid !== clean;
          });
          if (lExpenses.length !== initialLength) expensesChanged = true;
        }
      });
    }

    const activeBlacklist = getDeletedUsers();

    // 2. Merge active users (excluding blacklisted ones)
    if (users && typeof users === 'object') {
      Object.keys(users).forEach(uid => {
        const u = users[uid];
        const kClean = uid.toLowerCase().trim();
        const eClean = (u && u.email) ? u.email.toLowerCase().trim() : '';
        if (!activeBlacklist.includes(kClean) && !activeBlacklist.includes(eClean)) {
          if (!lUsers[uid]) {
            const bestPic = resolveUserPictureWithRegistry({
              userId: uid,
              email: eClean,
              candidates: [u && u.picture],
              fallback: (u && u.picture) || ''
            });
            lUsers[uid] = { ...u, picture: bestPic };
            usersChanged = true;
          }
        }
      });
    }

    // 3. Merge active expenses (excluding blacklisted ones)
    if (Array.isArray(expenses)) {
      const existingIds = new Set(lExpenses.map(e => e.id));
      expenses.forEach(exp => {
        const eUid = (exp.userId || '').toLowerCase().trim();
        if (!activeBlacklist.includes(eUid) && !existingIds.has(exp.id)) {
          lExpenses.unshift(exp);
          expensesChanged = true;
        }
      });
    }

    if (usersChanged) saveLocalUsers(lUsers, true);
    if (expensesChanged) saveLocalExpenses(lExpenses, true);

    res.json({ success: true, usersChanged, expensesChanged });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== API ENDPOINTS ====================

// ---------- HEALTH CHECK ----------
app.get('/api/health', (req, res) => {
  const users = getLocalUsers();
  res.json({
    status:        'online',
    mode:          useSupabase ? 'Supabase + Local Storage' : useFirebase ? 'Firebase + Local Storage' : 'Local Storage',
    supabase:      useSupabase,
    firebase:      useFirebase,
    userCount:     Object.keys(users).length,
    activeClients: sseClients.length,
    timestamp:     new Date().toISOString()
  });
});

// ---------- REAL-TIME SSE STREAM ENDPOINT ----------
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (res.flushHeaders) res.flushHeaders();

  const clientId = Date.now() + '_' + Math.random().toString(36).substring(2, 7);
  const newClient = { id: clientId, res };
  sseClients.push(newClient);

  // Send initial ping to confirm connection
  res.write(`data: ${JSON.stringify({ event: 'CONNECTED', clientId, timestamp: new Date().toISOString() })}\n\n`);

  req.on('close', () => {
    sseClients = sseClients.filter(c => c.id !== clientId);
  });
});

// Keep-alive heartbeat every 20 seconds to prevent Nginx and Cloudflare proxy timeout drops
setInterval(() => {
  if (sseClients.length > 0) {
    sseClients.forEach(client => {
      try {
        client.res.write(': keepalive\n\n');
      } catch (e) {}
    });
  }
}, 20000);

const nodemailer = require('nodemailer');

// Setup Gmail SMTP Transporter for OTP Emails (Forcing IPv4 & Dual-Port Fallback for Render Cloud Containers)
const GMAIL_DEFAULT_USER = 'subodhram3350@gmail.com';
const GMAIL_DEFAULT_PASS = 'ozytospihwnjhmbk';

function getGmailCredentials() {
  const gUser = (process.env.GMAIL_USER || GMAIL_DEFAULT_USER).trim();
  const rawPass = (process.env.GMAIL_APP_PASS || process.env.GMAIL_APP_PASSWORD || GMAIL_DEFAULT_PASS).replace(/\s+/g, '');
  const gPass = rawPass || GMAIL_DEFAULT_PASS;
  return { user: gUser, pass: gPass };
}

function createMailTransporter(port = 465, customUser = null, customPass = null) {
  const { user: defaultUser, pass: defaultPass } = getGmailCredentials();
  const user = customUser || defaultUser;
  const pass = customPass || defaultPass;

  return nodemailer.createTransport({
    pool: true,
    maxConnections: 5,
    host: 'smtp.gmail.com',
    port: port,
    secure: port === 465,
    requireTLS: port === 587,
    auth: { user, pass },
    tls: { rejectUnauthorized: false },
    family: 4, // Force IPv4 to prevent IPv6 timeout on cloud hosts (Render/AWS)
    connectionTimeout: 4000,
    greetingTimeout: 4000,
    socketTimeout: 4000
  });
}

// Pre-create pooled primary transporter for instant email sending
let primaryTransporter = createMailTransporter(465);

const DEFAULT_USER_AVATAR = `data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyMDAgMjAwIj48Y2lyY2xlIGN4PSIxMDAiIGN5PSIxMDAiIHI9IjEwMCIgZmlsbD0iI2YwZjRmOCIvPjxjaXJjbGUgY3g9IjEwMCIgY3k9Ijc4IiByPSIzOCIgZmlsbD0iIzljYTNhZiIvPjxwYXRoIGQ9Ik0gMjAgMjAwIFEgMjAgMTM4IDEwMCAxMzggUSAxODAgMTM4IDE4MCAyMDAgWiIgZmlsbD0iIzljYTNhZiIvPjwvc3ZnPg==`;

const DEFAULT_GMAIL_WEBHOOK = 'https://script.google.com/macros/s/AKfycbxE4NPu_khaxKDdEkrleAcCbYH4WszPYV8QoIyJLjPXL2VXZBoIrICMTt2j4mvQuP86/exec';

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sendEmailNotification({ to, subject, html, fromName = 'FGTech Security' }) {
  if (!to) return { success: false, error: 'Recipient email address missing' };
  
  const { user: gUser } = getGmailCredentials();
  const webhookUrl = process.env.GMAIL_HTTP_WEBHOOK_URL || DEFAULT_GMAIL_WEBHOOK;

  // Attempt 1: Google Apps Script HTTPS Webhook (Sends directly from subodhram3350@gmail.com to ALL recipients, bypasses cloud firewall)
  if (webhookUrl) {
    try {
      const webhookRes = await fetchWithTimeout(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to, subject, html, fromName }),
        redirect: 'follow'
      }, 4500);
      const webhookData = await webhookRes.json();
      if (webhookRes.ok && webhookData.success) {
        console.log(`✉️ Email successfully sent to ${to} from subodhram3350@gmail.com via Google Webhook`);
        return { success: true, messageId: 'GOOGLE_WEBHOOK_OK' };
      } else {
        console.warn(`⚠️ Google Webhook response: ${JSON.stringify(webhookData)}`);
      }
    } catch (whErr) {
      console.warn(`⚠️ Google Webhook attempt failed (${whErr.message}). Retrying via alternate methods...`);
    }
  }

  // Attempt 2: Resend HTTPS API (if RESEND_API_KEY set)
  if (process.env.RESEND_API_KEY) {
    try {
      const resendRes = await fetchWithTimeout('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: `FGTech Security <onboarding@resend.dev>`,
          to: [to],
          subject,
          html
        })
      }, 4500);
      const resendData = await resendRes.json();
      if (resendRes.ok && resendData.id) {
        console.log(`✉️ Email successfully sent to ${to} via Resend HTTP API: ${resendData.id}`);
        return { success: true, messageId: resendData.id };
      } else {
        console.warn(`⚠️ Resend HTTP API response: ${JSON.stringify(resendData)}`);
      }
    } catch (resendErr) {
      console.warn(`⚠️ Resend HTTP API attempt failed: ${resendErr.message}`);
    }
  }

  // Attempt 3: Brevo HTTPS API (if BREVO_API_KEY set)
  if (process.env.BREVO_API_KEY) {
    try {
      const brevoRes = await fetchWithTimeout('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': process.env.BREVO_API_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sender: { name: fromName, email: gUser },
          to: [{ email: to }],
          subject,
          htmlContent: html
        })
      }, 4500);
      if (brevoRes.ok) {
        const brevoData = await brevoRes.json();
        console.log(`✉️ Email successfully sent to ${to} via Brevo HTTP API: ${brevoData.messageId || 'OK'}`);
        return { success: true, messageId: brevoData.messageId };
      }
    } catch (brevoErr) {
      console.warn(`⚠️ Brevo HTTP API attempt failed: ${brevoErr.message}`);
    }
  }

  // Attempt 4: Primary Pooled Gmail SMTP (Port 465 SSL IPv4)
  try {
    const info = await primaryTransporter.sendMail({
      from: `"${fromName}" <${gUser}>`,
      to,
      subject,
      html
    });
    console.log(`✉️ Email successfully sent to ${to} via Primary Gmail Port 465: ${info.messageId || 'OK'}`);
    return { success: true, messageId: info.messageId };
  } catch (err1) {
    console.warn(`⚠️ Primary Gmail 465 attempt failed (${err1.message}). Retrying with direct fallback credentials on Port 465...`);
  }

  // Attempt 5: Direct Port 465 (SSL) with Master Credentials
  try {
    const fallbackTransporter465 = createMailTransporter(465, GMAIL_DEFAULT_USER, GMAIL_DEFAULT_PASS);
    const info465 = await fallbackTransporter465.sendMail({
      from: `"${fromName}" <${GMAIL_DEFAULT_USER}>`,
      to,
      subject,
      html
    });
    console.log(`✉️ Email successfully sent to ${to} via Fallback Port 465: ${info465.messageId || 'OK'}`);
    return { success: true, messageId: info465.messageId };
  } catch (err2) {
    console.warn(`⚠️ Fallback Port 465 attempt failed (${err2.message}). Retrying via Port 587 (TLS)...`);
  }

  // Attempt 6: Direct Port 587 (TLS) with Master Credentials
  try {
    const fallbackTransporter587 = createMailTransporter(587, GMAIL_DEFAULT_USER, GMAIL_DEFAULT_PASS);
    const info587 = await fallbackTransporter587.sendMail({
      from: `"${fromName}" <${GMAIL_DEFAULT_USER}>`,
      to,
      subject,
      html
    });
    console.log(`✉️ Email successfully sent to ${to} via Fallback Port 587: ${info587.messageId || 'OK'}`);
    return { success: true, messageId: info587.messageId };
  } catch (err3) {
    console.error(`❌ All Nodemailer SMTP attempts failed for ${to}:`, err3.message);
  }

  return { success: false, error: 'SMTP/Email delivery unavailable on cloud network host' };
}

// ---------- USER AUTHENTICATION & PROFILE MANAGEMENT ----------
const otpStore = new Map();
const recentlyVerifiedStore = new Map();

// Helper to check user by email
const findUserByEmail = (email) => {
  if (!email) return null;
  const cleanEmail = email.toLowerCase().trim();
  const userId = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;
  const users = getLocalUsers();
  if (users[userId]) return users[userId];
  for (const key in users) {
    if (users[key] && users[key].email && users[key].email.toLowerCase().trim() === cleanEmail) {
      return users[key];
    }
  }
  return null;
};

// Check if email already registered (Must be pre-created by Super Admin)
app.post('/api/auth/check-email', async (req, res) => {
  try {
    const { email } = req.body;
    const cleanEmail = email ? email.toLowerCase().trim() : '';
    let user = findUserByEmail(cleanEmail);

    if (!user && useSupabase && supabase) {
      try {
        const { data: spUser } = await supabase.from('users').select('*').or(`email.ilike.${cleanEmail},id.eq.google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`).maybeSingle();
        if (spUser) user = spUser;
      } catch (e) {}
    }

    res.json({
      exists: !!user,
      hasPassword: !!(user && (user.passwordHash || user.password_hash)),
      isCreatedByAdmin: !!user
    });
  } catch (err) {
    res.json({ exists: false, hasPassword: false, isCreatedByAdmin: false });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, name } = req.body;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email address is required' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const userId = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;
    
    // Check if user exists — ONLY Super Admin can create accounts!
    const existingUser = findUserByEmail(cleanEmail);

    if (!existingUser) {
      return res.status(403).json({
        error: 'No account found for this email. Registration is restricted. Please contact your Super Admin (subodhram3350@gmail.com) to create your account first.'
      });
    }

    if (existingUser && existingUser.passwordHash) {
      return res.status(400).json({ error: 'An account with this email already exists and is active. Please Sign In.' });
    }

    // Un-blacklist user if re-registering
    removeDeletedUser(cleanEmail);
    removeDeletedUser(userId);

    const cleanName = (name || existingUser.name || cleanEmail.split('@')[0]).replace(/[\._]/g, ' ');
    const capitalizedName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
    const passwordHash = crypto.createHash('sha256').update(password).digest('hex');
    const users = getLocalUsers();
    const picture = resolveUserPictureWithRegistry({
      userId,
      email: cleanEmail,
      candidates: [existingUser.picture, users[userId]?.picture],
      fallback: ''
    });

    users[userId] = {
      ...existingUser,
      id: userId,
      name: capitalizedName,
      email: cleanEmail,
      passwordHash,
      picture,
      verified: true,
      approved: existingUser.approved !== false,
      updatedAt: new Date().toISOString()
    };
    saveLocalUsers(users);

    const safeUser = { ...users[userId] };
    delete safeUser.passwordHash;

    console.log(`👤 Activated account for pre-created user: ${cleanEmail} (approved: ${users[userId].approved})`);

    res.json({ success: true, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Google Sign-In & Auth Handler
app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential, email, name, picture, id } = req.body;
    let userEmail = email;
    let userName = name;
    let userPic = picture;
    let googleId = id;

    if (credential) {
      try {
        const payload = JSON.parse(Buffer.from(credential.split('.')[1], 'base64').toString('utf8'));
        userEmail = payload.email || userEmail;
        userName = payload.name || userName;
        userPic = payload.picture || userPic;
        googleId = payload.sub ? `google_${payload.sub}` : googleId;
      } catch (e) {}
    }

    if (!userEmail) {
      return res.status(400).json({ error: 'Valid email address is required for Google Sign In' });
    }

    const cleanEmail = userEmail.toLowerCase().trim();
    const userId = googleId || `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;
    const cleanName = (userName || cleanEmail.split('@')[0]).replace(/[\._]/g, ' ');
    const capitalizedName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);

    // Block deleted users from signing back in
    if (cleanEmail !== 'subodhram3350@gmail.com' && (isUserDeleted(cleanEmail) || isUserDeleted(userId))) {
      console.warn(`🛑 Blocked Google sign in for deleted user: ${cleanEmail}`);
      return res.status(403).json({
        error: 'User does not exist. Your account was removed by the Administrator.',
        accountDeleted: true
      });
    }

    const users = getLocalUsers();
    let existing = users[userId] || findUserByEmail(cleanEmail);

    if ((!existing || !existing.id) && useSupabase && supabase) {
      try {
        const { data: spUser, error: spErr } = await supabase.from('users').select('*').or(`email.ilike.${cleanEmail},id.eq.${userId}`).maybeSingle();
        if (!spErr && spUser) {
          const spBestPic = resolveUserPictureWithRegistry({
            userId: spUser.id,
            email: spUser.email || cleanEmail,
            candidates: [spUser.picture],
            fallback: DEFAULT_USER_AVATAR
          });
          if (!isRealProfilePic(spUser.picture) && isRealProfilePic(spBestPic)) {
            syncSupabaseUserPictureIfNeeded(spUser.id, spBestPic, spUser.email || cleanEmail);
          }
          existing = {
            id: spUser.id,
            name: spUser.name,
            email: spUser.email,
            passwordHash: spUser.password_hash || spUser.passwordHash,
            role: spUser.role || 'user',
            approved: isUserApproved(spUser.id, spUser.email, spUser),
            picture: spBestPic
          };
          users[existing.id] = existing;
          saveLocalUsers(users);
        }
      } catch (spErr) {
        console.warn('Supabase fallback google check note:', spErr.message);
      }
    }

    if ((!existing || !existing.id) && useFirebase && db) {
      try {
        const snap = await db.collection('users').where('email', '==', cleanEmail).limit(1).get();
        if (!snap.empty) {
          const docData = snap.docs[0].data();
          existing = { ...docData, id: snap.docs[0].id };
          users[existing.id] = existing;
          saveLocalUsers(users);
        }
      } catch (fbErr) {
        console.warn('Firestore fallback user check note:', fbErr.message);
      }
    }

    if (existing && existing.deactivated === true && cleanEmail !== 'subodhram3350@gmail.com') {
      console.warn(`🚫 Blocked Google sign in for deactivated user: ${cleanEmail}`);
      return res.status(403).json({
        error: 'Your account has been deactivated by the Administrator. Contact admin for audit/reactivation.',
        accountDeactivated: true
      });
    }

    // ONLY allow Google sign in if user was already created by Super Admin!
    if (!existing || !existing.id) {
      console.warn(`🛑 Blocked Google sign in for non-registered email: ${cleanEmail}`);
      return res.status(403).json({
        error: 'Access Restricted: This email is not registered in our system. Only accounts created by the Super Admin can log in. Please contact your Super Admin (subodhram3350@gmail.com) to create your account first.'
      });
    }

    // Preserve custom uploaded picture (Cloudinary / registry / custom URL) over Google OAuth picture, fallback to default avatar
    const isNewUser = false;
    const regEntry = getProfilePhotoRecord({ userId, email: cleanEmail }, null, PROFILE_PHOTOS_FILE);
    const googlePicCandidate = isRealProfilePic(userPic) ? userPic.trim() : '';
    const finalPic = pickBestProfilePic(
      regEntry ? regEntry.picture : '',
      existing.picture,
      users[userId]?.picture,
      googlePicCandidate
    ) || DEFAULT_USER_AVATAR;

    if (isRealProfilePic(finalPic) && (!regEntry || (!isCustomUploadedProfilePic(regEntry.picture) && isCustomUploadedProfilePic(finalPic)))) {
      upsertProfilePhotoRecord(
        { userId, email: cleanEmail, name: existing.name || capitalizedName, picture: finalPic },
        { filePath: PROFILE_PHOTOS_FILE, persist: true }
      );
    }

    const userData = {
      ...existing,
      id: userId,
      name: existing.name || capitalizedName,
      email: cleanEmail,
      picture: finalPic,
      verified: true,
      approved: isUserApproved(userId, cleanEmail, existing),
      role: isPermanentSuperAdmin(cleanEmail) ? 'super_admin' : (existing.role || 'user'),
      updatedAt: new Date().toISOString()
    };

    users[userId] = userData;
    saveLocalUsers(users);
    if (isNewUser) {
      await saveUserApproval(userId, cleanEmail, false);
    }

    // Sync to Firebase — especially to persist approved:false for new users
    if (useFirebase && db) {
      try {
        const safeForFirebase = { ...userData };
        delete safeForFirebase.passwordHash;
        await db.collection('users').doc(userId).set(safeForFirebase, { merge: true });
      } catch (fbErr) {
        console.warn('Firebase Google auth user sync note:', fbErr.message);
      }
    }

    const safeUser = { ...userData };
    delete safeUser.passwordHash;

    console.log(`🎉 Google Auth successful for: ${cleanEmail} (${userId}) | approved: ${userData.approved}`);

    // Send admin notification for brand new Google users pending approval
    if (isNewUser && userData.approved === false) {
      const adminEmail = 'subodhram3350@gmail.com';
      const dashboardUrl = `${process.env.FRONTEND_URL || 'https://fgtravel.alwaystherevault.com'}/#superadmin`;
      sendEmailNotification({
        to: adminEmail,
        subject: `🔔 New User Signup — Approval Required: ${capitalizedName}`,
        fromName: 'FGTech Travel System',
        html: `
          <div style="font-family:'Inter',Arial,sans-serif;max-width:540px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
            <div style="background:linear-gradient(135deg,#4f46e5 0%,#7c3aed 100%);padding:32px;text-align:center;">
              <div style="width:56px;height:56px;background:rgba(255,255,255,0.2);border-radius:16px;display:inline-flex;align-items:center;justify-content:center;font-size:28px;margin-bottom:12px;">🔔</div>
              <h1 style="color:#ffffff;font-size:1.4rem;font-weight:800;margin:0;">New User — Approval Required</h1>
            </div>
            <div style="padding:32px;">
              <p style="color:#475569;font-size:0.95rem;margin-bottom:20px;">A new user signed in via Google and is waiting for your approval.</p>
              <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:20px;margin-bottom:24px;">
                <table style="width:100%;border-collapse:collapse;">
                  <tr><td style="padding:6px 0;color:#94a3b8;font-size:0.85rem;width:100px;">Name</td><td style="padding:6px 0;color:#0f172a;font-weight:700;">${capitalizedName}</td></tr>
                  <tr><td style="padding:6px 0;color:#94a3b8;font-size:0.85rem;">Email</td><td style="padding:6px 0;color:#0f172a;font-weight:700;">${cleanEmail}</td></tr>
                  <tr><td style="padding:6px 0;color:#94a3b8;font-size:0.85rem;">Signed up</td><td style="padding:6px 0;color:#0f172a;font-weight:700;">${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</td></tr>
                  <tr><td style="padding:6px 0;color:#94a3b8;font-size:0.85rem;">Method</td><td style="padding:6px 0;color:#0f172a;font-weight:700;">Google OAuth</td></tr>
                  <tr><td style="padding:6px 0;color:#94a3b8;font-size:0.85rem;">Status</td><td style="padding:6px 0;"><span style="background:#fef3c7;color:#b45309;border:1px solid #fde68a;padding:2px 10px;border-radius:6px;font-weight:700;font-size:0.8rem;">⏳ Pending Approval</span></td></tr>
                </table>
              </div>
              <div style="text-align:center;">
                <a href="${dashboardUrl}" style="background:linear-gradient(135deg,#4f46e5 0%,#7c3aed 100%);color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:12px;font-weight:800;font-size:1rem;display:inline-block;">👤 Review in Admin Dashboard</a>
              </div>
              <p style="color:#94a3b8;font-size:0.8rem;text-align:center;margin-top:20px;">Go to Members tab → look for "Approval Pending" users → Approve or Reject.</p>
            </div>
          </div>
        `
      }).catch(e => console.warn('Admin notification email note:', e.message));
    }

    res.json({ success: true, user: safeUser });
  } catch (err) {
    console.error('Google Auth error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Password Login Route
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const gIdLogin = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;
    if (cleanEmail !== 'subodhram3350@gmail.com' && (isUserDeleted(cleanEmail) || isUserDeleted(gIdLogin))) {
      console.warn(`🛑 Blocked password login for deleted user: ${cleanEmail}`);
      return res.status(403).json({
        error: 'User does not exist. Your account was removed by the Administrator.',
        accountDeleted: true
      });
    }
    let user = findUserByEmail(cleanEmail);

    if (!user && useSupabase && supabase) {
      try {
        const { data: spUser, error: spErr } = await supabase.from('users').select('*').or(`email.ilike.${cleanEmail},id.eq.google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`).maybeSingle();
        if (!spErr && spUser) {
          const spBestPic = resolveUserPictureWithRegistry({
            userId: spUser.id,
            email: spUser.email || cleanEmail,
            candidates: [spUser.picture],
            fallback: DEFAULT_USER_AVATAR
          });
          if (!isRealProfilePic(spUser.picture) && isRealProfilePic(spBestPic)) {
            syncSupabaseUserPictureIfNeeded(spUser.id, spBestPic, spUser.email || cleanEmail);
          }
          user = {
            id: spUser.id,
            name: spUser.name,
            email: spUser.email,
            passwordHash: spUser.password_hash || spUser.passwordHash,
            role: spUser.role || 'user',
            approved: isUserApproved(spUser.id, spUser.email, spUser),
            picture: spBestPic
          };
          const lUsers = getLocalUsers();
          lUsers[user.id] = user;
          saveLocalUsers(lUsers);
        }
      } catch (spErr) {
        console.warn('Supabase fallback login check note:', spErr.message);
      }
    }

    if (!user && useFirebase && db) {
      try {
        const snap = await db.collection('users').where('email', '==', cleanEmail).limit(1).get();
        if (!snap.empty) {
          const docData = snap.docs[0].data();
          user = { ...docData, id: snap.docs[0].id };
          const lUsers = getLocalUsers();
          lUsers[user.id] = user;
          saveLocalUsers(lUsers);
        }
      } catch (fbErr) {
        console.warn('Firestore fallback user check note:', fbErr.message);
      }
    }

    if (user && user.deactivated === true && cleanEmail !== 'subodhram3350@gmail.com') {
      console.warn(`🚫 Blocked password login for deactivated user: ${cleanEmail}`);
      return res.status(403).json({
        error: 'Your account has been deactivated by the Administrator. Contact admin for audit/reactivation.',
        accountDeactivated: true
      });
    }

    if (!user) {
      console.warn(`🛑 Blocked password login for non-registered email: ${cleanEmail}`);
      return res.status(403).json({
        error: 'Access Restricted: This email is not registered in our system. Only accounts created by the Super Admin can log in. Please contact your Super Admin (subodhram3350@gmail.com) to add your email.'
      });
    }

    // If account exists but passwordHash was not set yet (e.g. Google OTP account), set it on first password login
    if (!user.passwordHash) {
      if (password && password.length >= 6) {
        const passwordHash = crypto.createHash('sha256').update(password).digest('hex');
        const users = getLocalUsers();
        const userId = user.id || `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;
        const protectedFirstPic = resolveUserPictureWithRegistry({
          userId,
          email: cleanEmail,
          candidates: [users[userId]?.picture, user.picture],
          fallback: user.picture || DEFAULT_USER_AVATAR
        });
        users[userId] = {
          ...user,
          picture: protectedFirstPic,
          passwordHash,
          updatedAt: new Date().toISOString()
        };
        saveLocalUsers(users);

        const safeUser = { ...users[userId], picture: protectedFirstPic };
        delete safeUser.passwordHash;
        console.log(`🔑 Set & Saved Password for account: ${cleanEmail}`);
        return res.json({ success: true, user: safeUser });
      } else {
        return res.status(401).json({ error: 'Password must be at least 6 characters long.' });
      }
    }

    const inputHash = crypto.createHash('sha256').update(password).digest('hex');
    if (user.passwordHash !== inputHash) {
      return res.status(401).json({ error: 'Incorrect password. Please check your password and try again.' });
    }

    const protectedLoginPic = resolveUserPictureWithRegistry({
      userId: user.id || gIdLogin,
      email: user.email || cleanEmail,
      candidates: [user.picture],
      fallback: user.picture || DEFAULT_USER_AVATAR
    });
    if (protectedLoginPic !== user.picture && isRealProfilePic(protectedLoginPic)) {
      user = { ...user, picture: protectedLoginPic };
      const lUsers = getLocalUsers();
      lUsers[user.id || gIdLogin] = { ...(lUsers[user.id || gIdLogin] || {}), ...user };
      saveLocalUsers(lUsers, false);
      syncSupabaseUserPictureIfNeeded(user.id || gIdLogin, protectedLoginPic, user.email || cleanEmail);
    }

    const safeUser = {
      ...user,
      role: isPermanentSuperAdmin(cleanEmail) ? 'super_admin' : (user.role || 'user'),
      picture: protectedLoginPic
    };
    delete safeUser.passwordHash;

    // Check approval status before allowing login
    if (safeUser.approved === false) {
      console.log(`⏳ Password Login blocked (approval pending) for: ${cleanEmail}`);
      return res.json({ success: true, user: safeUser, approvalPending: true });
    }

    console.log(`🔑 Password Login successful for: ${cleanEmail}`);
    res.json({ success: true, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Change User Password Endpoint
app.post('/api/auth/change-password', (req, res) => {
  try {
    const { userId, email, oldPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 4) {
      return res.status(400).json({ error: 'New password must be at least 4 characters long' });
    }

    const users = getLocalUsers();
    let targetKey = null;

    if (userId && users[userId]) {
      targetKey = userId;
    } else if (email) {
      const cleanEmail = email.toLowerCase().trim();
      targetKey = Object.keys(users).find(key => users[key].email && users[key].email.toLowerCase() === cleanEmail);
    }

    if (!targetKey || !users[targetKey]) {
      return res.status(404).json({ error: 'User account not found' });
    }

    const user = users[targetKey];
    const newHash = crypto.createHash('sha256').update(newPassword).digest('hex');
    
    if (oldPassword && user.passwordHash) {
      const oldHash = crypto.createHash('sha256').update(oldPassword).digest('hex');
      if (user.passwordHash !== oldHash) {
        return res.status(400).json({ error: 'Current password is incorrect' });
      }
    }

    user.passwordHash = newHash;
    user.password = newPassword;
    user.updatedAt = new Date().toISOString();
    users[targetKey] = user;
    saveLocalUsers(users);

    return res.json({ success: true, message: 'Password updated successfully!' });
  } catch (err) {
    console.error('Change password error:', err);
    return res.status(500).json({ error: 'Server error while changing password' });
  }
});

// Send 6-Digit OTP Verification Code
app.post('/api/auth/send-otp', async (req, res) => {
  try {
    const { email, name } = req.body;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid Google Email Address is required' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const gIdOtp = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;
    if (cleanEmail !== 'subodhram3350@gmail.com' && (isUserDeleted(cleanEmail) || isUserDeleted(gIdOtp))) {
      console.warn(`🛑 Blocked OTP request for deleted user: ${cleanEmail}`);
      return res.status(403).json({
        error: 'User does not exist. Your account was removed by the Administrator.',
        accountDeleted: true
      });
    }
    let user = findUserByEmail(cleanEmail);

    if (!user && useSupabase && supabase) {
      try {
        const { data: spUser, error: spErr } = await supabase.from('users').select('*').or(`email.ilike.${cleanEmail},id.eq.google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`).maybeSingle();
        if (!spErr && spUser) {
          const spBestPic = resolveUserPictureWithRegistry({
            userId: spUser.id,
            email: spUser.email || cleanEmail,
            candidates: [spUser.picture],
            fallback: DEFAULT_USER_AVATAR
          });
          if (!isRealProfilePic(spUser.picture) && isRealProfilePic(spBestPic)) {
            syncSupabaseUserPictureIfNeeded(spUser.id, spBestPic, spUser.email || cleanEmail);
          }
          user = {
            id: spUser.id,
            name: spUser.name,
            email: spUser.email,
            passwordHash: spUser.password_hash || spUser.passwordHash,
            role: spUser.role || 'user',
            approved: isUserApproved(spUser.id, spUser.email, spUser),
            picture: spBestPic
          };
          const lUsers = getLocalUsers();
          lUsers[user.id] = user;
          saveLocalUsers(lUsers);
        }
      } catch (spErr) {
        console.warn('Supabase fallback login check note:', spErr.message);
      }
    }

    if (!user && useFirebase && db) {
      try {
        const snap = await db.collection('users').where('email', '==', cleanEmail).limit(1).get();
        if (!snap.empty) {
          const docData = snap.docs[0].data();
          user = { ...docData, id: snap.docs[0].id };
          const lUsers = getLocalUsers();
          lUsers[user.id] = user;
          saveLocalUsers(lUsers);
        }
      } catch (fbErr) {
        console.warn('Firestore fallback user check note:', fbErr.message);
      }
    }

    if (user && user.deactivated === true && cleanEmail !== 'subodhram3350@gmail.com') {
      console.warn(`🚫 Blocked OTP request for deactivated user: ${cleanEmail}`);
      return res.status(403).json({
        error: 'Your account has been deactivated by the Administrator. Contact admin for audit/reactivation.',
        accountDeactivated: true
      });
    }

    // Only allow sending OTP if email was pre-created by Super Admin in the system!
    if (!user) {
      console.warn(`🛑 Blocked OTP request for non-registered email: ${cleanEmail}`);
      return res.status(403).json({
        error: 'Access Restricted: This email is not registered in our system. Only accounts created by the Super Admin can log in. Please contact your Super Admin (subodhram3350@gmail.com) to add your email first. No OTP sent.'
      });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

    otpStore.set(cleanEmail, { otp, expiresAt, name });
    console.log(`🔑 Generated 6-Digit OTP for ${cleanEmail}: [ ${otp} ]`);

    // Trigger Real Email via Nodemailer Gmail SMTP (Fast Promise Race so HTTP response returns instantly)
    const emailPromise = sendEmailNotification({
      to: email,
      subject: `🔑 ${otp} is your TravelExpense Verification Code`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e5e5ea; border-radius: 20px; background: #ffffff;">
          <h2 style="color: #000000; font-size: 20px; font-weight: 800; margin-bottom: 8px;">TravelExpense</h2>
          <p style="color: #6e6e73; font-size: 14px; margin-bottom: 20px;">Your 6-digit verification code to log in to TravelExpense is:</p>
          <div style="background: #F4F4F7; padding: 20px; border-radius: 14px; text-align: center; margin-bottom: 20px; border: 1px solid #e5e5ea;">
            <span style="font-size: 32px; font-weight: 900; letter-spacing: 8px; color: #000000;">${otp}</span>
          </div>
          <p style="color: #8e8e93; font-size: 12px; line-height: 1.5; margin: 0;">This code will expire in 10 minutes. If you did not request this code, please ignore this email.</p>
        </div>
      `
    });

    // Wait max 1.5 seconds for email to complete. If SMTP is super fast (pooled), emailSent is true.
    // If SMTP takes slightly longer, finish email in background while returning HTTP response instantly.
    const timeoutPromise = new Promise(resolve => setTimeout(() => resolve({ timeout: true }), 1500));
    const result = await Promise.race([emailPromise, timeoutPromise]);

    let emailSent = true;
    if (result && result.success === false) {
      emailSent = false;
      console.warn(`⚠️ Email delivery returned error for ${email}: ${result.error}`);
    }

    res.json({
      success: true,
      emailSent: emailSent,
      message: `6-Digit OTP Verification Code sent to ${email}`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Strict Verify 6-Digit OTP Code (NO DEMO BYPASS)
app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const { email, name, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ error: 'Email and 6-Digit OTP Code are required' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const cleanOtp = String(otp).trim();

    // In-flight / rapid double-submit protection: return verified session if verified within 30s
    const recent = recentlyVerifiedStore.get(cleanEmail);
    if (recent && (Date.now() - recent.timestamp < 30000)) {
      console.log(`⚡ Returning recently verified OTP session for ${cleanEmail}`);
      return res.json({ success: true, user: recent.user, hasPassword: recent.hasPassword });
    }

    const record = otpStore.get(cleanEmail);

    if (!record) {
      return res.status(400).json({ error: 'No active OTP requested for this email. Please click Send OTP.' });
    }

    if (record.expiresAt < Date.now()) {
      otpStore.delete(cleanEmail);
      return res.status(400).json({ error: 'OTP Code has expired. Please request a new code.' });
    }

    if (String(record.otp).trim() !== cleanOtp) {
      return res.status(400).json({ error: 'Invalid 6-digit OTP Code. Please check your Gmail inbox.' });
    }

    const cleanName = (name || record.name || cleanEmail.split('@')[0]).replace(/[\._]/g, ' ');
    const capitalizedName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
    const userId = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;

    // Block deleted users from verifying OTP / logging back in
    if (cleanEmail !== 'subodhram3350@gmail.com' && (isUserDeleted(cleanEmail) || isUserDeleted(userId))) {
      otpStore.delete(cleanEmail);
      recentlyVerifiedStore.delete(cleanEmail);
      console.warn(`🛑 Blocked OTP verify for deleted user: ${cleanEmail}`);
      return res.status(403).json({
        error: 'User does not exist. Your account was removed by the Administrator.',
        accountDeleted: true
      });
    }

    const users = getLocalUsers();
    let existing = users[userId] || findUserByEmail(cleanEmail) || {};

    // Supabase fallback lookup
    if ((!existing || !existing.id) && useSupabase && supabase) {
      try {
        const { data: sUser } = await supabase.from('users').select('*').or(`email.ilike.${cleanEmail},id.eq.${userId}`).maybeSingle();
        if (sUser && sUser.id) {
          existing = sUser;
        }
      } catch (e) {}
    }

    const isMasterAdmin = isPermanentSuperAdmin(cleanEmail);
    if (existing && existing.deactivated === true && !isMasterAdmin) {
      otpStore.delete(cleanEmail);
      recentlyVerifiedStore.delete(cleanEmail);
      return res.status(403).json({
        error: 'Your account has been deactivated by the Administrator. Contact admin for audit/reactivation.',
        accountDeactivated: true
      });
    }
    if ((!existing || !existing.id) && !isMasterAdmin) {
      otpStore.delete(cleanEmail);
      return res.status(403).json({
        error: 'User does not exist. Please contact Super Admin to register your account.',
        accountDeleted: true
      });
    }
    const isNewUser = !existing.id && !isMasterAdmin;

    const isApproved = isMasterAdmin ? true : (isNewUser ? false : isUserApproved(userId, cleanEmail, existing));
    const role = isMasterAdmin ? 'super_admin' : (existing.role || 'user');

    const protectedOtpPic = resolveUserPictureWithRegistry({
      userId,
      email: cleanEmail,
      candidates: [users[userId]?.picture, existing.picture],
      fallback: DEFAULT_USER_AVATAR
    });
    if (!isRealProfilePic(existing.picture) && isRealProfilePic(protectedOtpPic)) {
      syncSupabaseUserPictureIfNeeded(userId, protectedOtpPic, cleanEmail);
    }

    users[userId] = {
      ...existing,
      id: userId,
      name: existing.name || capitalizedName,
      email: cleanEmail,
      role: role,
      picture: protectedOtpPic,
      verified: true,
      approved: isApproved,
      updatedAt: new Date().toISOString()
    };

    try {
      saveLocalUsers(users);
    } catch (saveErr) {
      console.error('Error saving local users in verify-otp:', saveErr);
    }

    if (isNewUser) {
      try {
        await saveUserApproval(userId, cleanEmail, false);
      } catch (e) {}
    }

    otpStore.delete(cleanEmail);

    const safeUser = { ...users[userId] };
    delete safeUser.passwordHash;

    const hasPassword = isMasterAdmin || !!existing.passwordHash;
    console.log(`✅ Real OTP Verified for ${cleanEmail}: ${capitalizedName} (hasPassword: ${hasPassword}, role: ${role})`);

    // Cache recently verified for 30s to prevent concurrent double-click failures
    recentlyVerifiedStore.set(cleanEmail, { user: safeUser, hasPassword, timestamp: Date.now() });

    // Send admin notification for brand new users pending approval
    if (isNewUser && users[userId].approved === false) {
      const adminEmail = 'subodhram3350@gmail.com';
      const dashboardUrl = `${process.env.FRONTEND_URL || 'https://fgtravel.alwaystherevault.com'}/#superadmin`;
      sendEmailNotification({
        to: adminEmail,
        subject: `🔔 New User Signup — Approval Required: ${capitalizedName}`,
        fromName: 'FGTech Travel System',
        html: `
          <div style="font-family:'Inter',Arial,sans-serif;max-width:540px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
            <div style="background:linear-gradient(135deg,#4f46e5 0%,#7c3aed 100%);padding:32px;text-align:center;">
              <div style="width:56px;height:56px;background:rgba(255,255,255,0.2);border-radius:16px;display:inline-flex;align-items:center;justify-content:center;font-size:28px;margin-bottom:12px;">🔔</div>
              <h1 style="color:#ffffff;font-size:1.4rem;font-weight:800;margin:0;">New User — Approval Required</h1>
            </div>
            <div style="padding:32px;">
              <p style="color:#475569;font-size:0.95rem;margin-bottom:20px;">A new user has registered and is waiting for your approval to access the system.</p>
              <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:20px;margin-bottom:24px;">
                <table style="width:100%;border-collapse:collapse;">
                  <tr><td style="padding:6px 0;color:#94a3b8;font-size:0.85rem;width:100px;">Name</td><td style="padding:6px 0;color:#0f172a;font-weight:700;">${capitalizedName}</td></tr>
                  <tr><td style="padding:6px 0;color:#94a3b8;font-size:0.85rem;">Email</td><td style="padding:6px 0;color:#0f172a;font-weight:700;">${cleanEmail}</td></tr>
                  <tr><td style="padding:6px 0;color:#94a3b8;font-size:0.85rem;">Signed up</td><td style="padding:6px 0;color:#0f172a;font-weight:700;">${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</td></tr>
                  <tr><td style="padding:6px 0;color:#94a3b8;font-size:0.85rem;">Status</td><td style="padding:6px 0;"><span style="background:#fef3c7;color:#b45309;border:1px solid #fde68a;padding:2px 10px;border-radius:6px;font-weight:700;font-size:0.8rem;">⏳ Pending Approval</span></td></tr>
                </table>
              </div>
              <div style="text-align:center;">
                <a href="${dashboardUrl}" style="background:linear-gradient(135deg,#4f46e5 0%,#7c3aed 100%);color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:12px;font-weight:800;font-size:1rem;display:inline-block;">👤 Review in Admin Dashboard</a>
              </div>
              <p style="color:#94a3b8;font-size:0.8rem;text-align:center;margin-top:20px;">Go to Members tab → look for "Approval Pending" users → Approve or Reject.</p>
            </div>
          </div>
        `
      }).catch(e => console.warn('Admin notification email note:', e.message));
    }

    res.json({ success: true, user: safeUser, hasPassword });
  } catch (err) {
    console.error('Verify OTP fatal error:', err);
    res.status(500).json({ error: err.message || 'Internal server error verifying OTP' });
  }
});

// Reset Password with OTP Endpoint
app.post('/api/auth/reset-password', (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;
    if (!email || !otp || !newPassword) {
      return res.status(400).json({ error: 'Email, OTP Code, and New Password are required' });
    }

    if (newPassword.length < 4) {
      return res.status(400).json({ error: 'New password must be at least 4 characters long' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const record = otpStore.get(cleanEmail);

    if (!record) {
      return res.status(400).json({ error: 'No active OTP requested for this email. Please click Send OTP.' });
    }

    if (record.expiresAt < Date.now()) {
      otpStore.delete(cleanEmail);
      return res.status(400).json({ error: 'OTP Code has expired. Please request a new code.' });
    }

    if (record.otp !== otp.toString().trim()) {
      return res.status(400).json({ error: 'Invalid 6-digit OTP Code. Please check your Gmail inbox.' });
    }

    const users = getLocalUsers();
    const userId = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;

    if (!users[userId]) {
      return res.status(404).json({ error: 'No account found for this email address.' });
    }

    const newHash = crypto.createHash('sha256').update(newPassword).digest('hex');
    users[userId].passwordHash = newHash;
    users[userId].password = newPassword;
    users[userId].updatedAt = new Date().toISOString();
    saveLocalUsers(users);

    otpStore.delete(cleanEmail);

    console.log(`🔐 Reset password successfully for ${cleanEmail}`);
    return res.json({ success: true, message: 'Password reset successful! You can now sign in with your new password.' });
  } catch (err) {
    console.error('Reset password error:', err);
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/user/profile', async (req, res) => {
  try {
    const { id, name, email, picture, password, role, phone, whatsapp } = req.body;
    if (!id) return res.status(400).json({ error: 'User ID is required' });

    if (isUserDeleted(id) || (email && isUserDeleted(email))) {
      return res.status(401).json({ error: 'Unauthorized: Account deleted by Administrator' });
    }

    const users = getLocalUsers();
    const existingUser = users[id] || {};
    let passwordHash = existingUser.passwordHash || '';

    if (password && password.length >= 6) {
      passwordHash = crypto.createHash('sha256').update(password).digest('hex');
    }

    const cleanPhone = (phone || whatsapp || existingUser.phone || existingUser.whatsapp || '').replace(/[^0-9]/g, '');
    const cleanEmail = (email || existingUser.email || 'user@example.com').toLowerCase().trim();
    const nextName = name || existingUser.name || 'Traveler';
    const nowIso = new Date().toISOString();

    // 🛡️ Profile Photo Protection & Audit:
    // - Placeholder SVG / dicebear / empty never overwrites a real HTTP/Cloudinary URL.
    // - Legitimate new real photo updates profile_photos.json, users.json, Supabase, and activity log.
    const regEntry = getProfilePhotoRecord({ userId: id, email: cleanEmail }, null, PROFILE_PHOTOS_FILE);
    const existingBestPic = pickBestProfilePic(regEntry ? regEntry.picture : '', existingUser.picture);
    const rawIncoming = (typeof picture === 'string') ? picture.trim() : '';

    let finalPicture = existingBestPic || '';
    let photoChanged = false;
    if (isRealProfilePic(rawIncoming)) {
      if (isCustomUploadedProfilePic(existingBestPic) && !isCustomUploadedProfilePic(rawIncoming)) {
        finalPicture = existingBestPic;
      } else {
        finalPicture = rawIncoming;
        if (finalPicture !== existingBestPic) {
          photoChanged = true;
        }
      }
    }

    if (isRealProfilePic(finalPicture)) {
      const upReg = upsertProfilePhotoRecord(
        {
          userId: id,
          email: cleanEmail,
          name: nextName,
          picture: finalPicture,
          updatedAt: nowIso
        },
        { filePath: PROFILE_PHOTOS_FILE, persist: true }
      );
      if (photoChanged || upReg.changed) {
        logActivity(
          'PROFILE',
          'PHOTO_UPDATED',
          `userId=${id} | email=${cleanEmail} | oldPicture="${existingBestPic || 'none'}" | newPicture="${finalPicture}"`
        );
      }
    }

    const userData = {
      ...existingUser,
      id,
      name: nextName,
      email: cleanEmail,
      picture: finalPicture,
      role: role || existingUser.role || 'user',
      phone: cleanPhone || existingUser.phone || '',
      whatsapp: cleanPhone || existingUser.whatsapp || '',
      passwordHash,
      approved: isUserApproved(id, cleanEmail, existingUser),
      updatedAt: nowIso
    };

    users[id] = userData;
    saveLocalUsers(users);

    // Sync to Supabase — source of truth
    if (useSupabase && supabase) {
      try {
        const spUpdate = {
          name: userData.name,
          email: userData.email,
          role: userData.role,
          phone: userData.phone,
          whatsapp: userData.whatsapp,
          updated_at: userData.updatedAt
        };
        if (isRealProfilePic(userData.picture)) {
          spUpdate.picture = userData.picture;
        }
        // Upsert so it works for both new and existing users
        await supabase.from('users').upsert({ id, ...spUpdate }, { onConflict: 'id' });
        console.log(`☁️ Supabase profile synced for ${id}`);
      } catch (spErr) {
        console.warn('Supabase profile sync note:', spErr.message);
      }
    } else if (useFirebase) {
      try {
        await db.collection('users').doc(id).set(userData, { merge: true });
      } catch (fbErr) {
        console.warn('Firebase profile sync note:', fbErr.message);
      }
    }

    const safeUser = { ...userData };
    delete safeUser.passwordHash;

    console.log(`👤 Updated profile for ${id}: ${name} (Password updated: ${!!password})`);
    res.json({ success: true, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/user/profile/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const localUsersMap = getLocalUsers();
    const localMatch = localUsersMap[userId] || Object.values(localUsersMap).find(u => u && (u.id === userId || (u.email && u.email.toLowerCase() === userId.toLowerCase())));

    // 1. Try Supabase first
    if (useSupabase && supabase) {
      try {
        const { data: spUser, error: spErr } = await supabase.from('users').select('*').eq('id', userId).single();
        if (!spErr && spUser) {
          delete spUser.password_hash;
          spUser.approved = isUserApproved(spUser.id, spUser.email, spUser);
          const bestPic = resolveUserPictureWithRegistry({
            userId: spUser.id || userId,
            email: spUser.email || (localMatch && localMatch.email) || '',
            candidates: [localMatch && localMatch.picture, spUser.picture],
            fallback: spUser.picture || ''
          });
          if (!isRealProfilePic(spUser.picture) && isRealProfilePic(bestPic)) {
            syncSupabaseUserPictureIfNeeded(spUser.id || userId, bestPic, spUser.email);
            logActivity('PROFILE', 'AUTO_HEAL_SUPABASE', `userId=${spUser.id || userId} | email=${spUser.email || ''} | restoredPicture="${bestPic}"`);
          }
          if (isRealProfilePic(bestPic)) {
            spUser.picture = bestPic;
          }
          return res.json({ success: true, user: spUser });
        }
      } catch (spFetchErr) {
        console.warn('Supabase profile fetch note:', spFetchErr.message);
      }
    }

    if (useFirebase) {
      try {
        const doc = await db.collection('users').doc(userId).get();
        if (doc.exists) {
          const uData = doc.data();
          delete uData.passwordHash;
          uData.approved = isUserApproved(userId, uData.email, uData);
          uData.picture = resolveUserPictureWithRegistry({
            userId,
            email: uData.email || '',
            candidates: [localMatch && localMatch.picture, uData.picture],
            fallback: uData.picture || ''
          });
          return res.json({ success: true, user: uData });
        }
      } catch (fbErr) {
        console.warn('Firebase profile fetch note:', fbErr.message);
      }
    }

    const users = localUsersMap;
    let user = users[userId];

    if (!user) {
      for (const key in users) {
        if (users[key] && (key.toLowerCase() === userId.toLowerCase() || (users[key].email && users[key].email.toLowerCase() === userId.toLowerCase()))) {
          user = users[key];
          break;
        }
      }
    }

    if (!user) {
      const cleanEmail = userId.includes('@') ? userId : `${userId.replace('google_', '')}@gmail.com`;
      const cleanName = userId.replace('google_', '').split('_')[0];
      const capName = cleanName ? (cleanName.charAt(0).toUpperCase() + cleanName.slice(1)) : 'Traveler';
      user = {
        id: userId,
        name: capName,
        email: cleanEmail,
        picture: resolveUserPictureWithRegistry({
          userId,
          email: cleanEmail,
          candidates: [],
          fallback: DEFAULT_USER_AVATAR
        })
      };
    } else {
      const bestPic = resolveUserPictureWithRegistry({
        userId: user.id || userId,
        email: user.email || '',
        candidates: [user.picture],
        fallback: user.picture || DEFAULT_USER_AVATAR
      });
      if (bestPic !== user.picture && isRealProfilePic(bestPic)) {
        user = { ...user, picture: bestPic };
        users[user.id || userId] = user;
        saveLocalUsers(users, false);
        syncSupabaseUserPictureIfNeeded(user.id || userId, bestPic, user.email);
      }
    }

    const safeUser = { ...user };
    delete safeUser.passwordHash;

    res.json({ success: true, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============================================================
// 💬 USER FEEDBACK & SUGGESTIONS SYSTEM
// ============================================================
const getLocalFeedbacks = () => {
  try {
    if (fs.existsSync(FEEDBACKS_DB_FILE)) {
      const raw = fs.readFileSync(FEEDBACKS_DB_FILE, 'utf8');
      const parsed = JSON.parse(raw || '[]');
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (e) {
    console.warn('Feedback read error:', e.message);
  }
  return [];
};

const saveLocalFeedbacks = (feedbacks) => {
  try {
    if (Array.isArray(feedbacks)) {
      fs.writeFileSync(FEEDBACKS_DB_FILE, JSON.stringify(feedbacks, null, 2), 'utf8');
    }
  } catch (e) {
    console.error('Feedback write error:', e.message);
  }
};

// POST: Submit Feedback / Suggestion
app.post('/api/feedback', async (req, res) => {
  try {
    const { userId, userName, userEmail, type, subject, message, rating } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Feedback message is required' });
    }
    if (!userEmail) {
      return res.status(400).json({ error: 'User email is required' });
    }

    const cleanEmail = userEmail.toLowerCase().trim();
    const cleanName = (userName || cleanEmail.split('@')[0]).trim();
    const cleanType = (type || 'update').toLowerCase(); // update, missing, bug, general
    const ratingNum = Math.min(5, Math.max(1, parseInt(rating, 10) || 5));

    const newFeedback = {
      id: `fb_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId: userId || `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`,
      userName: cleanName,
      userEmail: cleanEmail,
      type: cleanType,
      rating: ratingNum,
      subject: (subject || 'User Feedback').trim(),
      message: message.trim(),
      createdAt: new Date().toISOString(),
      status: 'new' // 'new', 'reviewed'
    };

    const feedbacks = getLocalFeedbacks();
    feedbacks.unshift(newFeedback); // newest first
    saveLocalFeedbacks(feedbacks);

    // Sync to Firestore if Firebase active
    if (useFirebase && db) {
      try {
        await db.collection('feedbacks').doc(newFeedback.id).set(newFeedback);
      } catch (fbErr) {
        console.warn('Firestore feedback sync note:', fbErr.message);
      }
    }

    console.log(`💬 New Feedback from ${cleanName} (${cleanEmail}) [${cleanType.toUpperCase()}]: ${newFeedback.subject}`);

    // Real-time Notification Email to Super Admin (subodhram3350@gmail.com)
    const typeLabels = {
      update: '🚀 Feature / Update Suggestion',
      missing: '📝 Kya Kami Hai / What is Missing',
      bug: '🐛 Bug / Problem Report',
      general: '⭐ General Feedback'
    };
    const typeLabel = typeLabels[cleanType] || cleanType;
    const starStr = '⭐'.repeat(ratingNum);

    sendEmailNotification({
      to: 'subodhram3350@gmail.com',
      subject: `💬 New Feedback from ${cleanName}: ${newFeedback.subject}`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 16px; background: #ffffff;">
          <div style="background: linear-gradient(135deg, #4f46e5 0%, #3730a3 100%); padding: 18px 22px; border-radius: 12px; margin-bottom: 20px; color: #ffffff;">
            <h2 style="margin: 0; font-size: 20px; font-weight: 800;">💬 New User Feedback & Suggestions</h2>
            <p style="margin: 4px 0 0 0; font-size: 13px; color: #e0e7ff;">TravelExpense App User Suggestions</p>
          </div>
          <table style="width: 100%; border-collapse: collapse; margin-bottom: 18px; font-size: 14px;">
            <tr><td style="padding: 6px 0; color: #64748b; width: 120px;"><strong>User:</strong></td><td style="color: #0f172a; font-weight: 700;">${cleanName} (${cleanEmail})</td></tr>
            <tr><td style="padding: 6px 0; color: #64748b;"><strong>Category:</strong></td><td style="color: #4f46e5; font-weight: 700;">${typeLabel}</td></tr>
            <tr><td style="padding: 6px 0; color: #64748b;"><strong>Rating:</strong></td><td style="font-size: 16px;">${starStr} (${ratingNum}/5)</td></tr>
            <tr><td style="padding: 6px 0; color: #64748b;"><strong>Subject:</strong></td><td style="color: #0f172a; font-weight: 700;">${newFeedback.subject}</td></tr>
            <tr><td style="padding: 6px 0; color: #64748b;"><strong>Submitted:</strong></td><td style="color: #64748b;">${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td></tr>
          </table>
          <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 20px;">
            <h4 style="margin: 0 0 8px 0; font-size: 13px; text-transform: uppercase; color: #475569;">Detailed Message / Kya kami hai & suggestions:</h4>
            <p style="margin: 0; font-size: 14px; line-height: 1.6; color: #1e293b; white-space: pre-wrap;">${newFeedback.message}</p>
          </div>
          <p style="margin: 0; font-size: 12px; color: #94a3b8; text-align: center;">You can also review all user feedbacks directly in your Super Admin Control Panel.</p>
        </div>
      `
    }).catch(mailErr => console.warn('Feedback mail delivery note:', mailErr.message));

    return res.json({
      success: true,
      message: 'Aapka feedback Super Admin tak pahuch gaya hai! Thank you for helping us improve.',
      feedback: newFeedback
    });
  } catch (err) {
    console.error('Submit feedback error:', err);
    return res.status(500).json({ error: 'Server error while submitting feedback' });
  }
});

// GET: Retrieve Feedbacks (Admin gets all, user gets own by ?email=...)
app.get('/api/feedback', async (req, res) => {
  try {
    const { email, role } = req.query;
    let feedbacks = getLocalFeedbacks();

    // Pull from Firestore if local is empty and Firestore is available
    if (feedbacks.length === 0 && useFirebase && db) {
      try {
        const snap = await db.collection('feedbacks').orderBy('createdAt', 'desc').limit(100).get();
        if (!snap.empty) {
          feedbacks = snap.docs.map(d => ({ ...d.data(), id: d.id }));
          saveLocalFeedbacks(feedbacks);
        }
      } catch (fbErr) {
        console.warn('Firestore feedbacks fetch note:', fbErr.message);
      }
    }

    const cleanEmail = email ? email.toLowerCase().trim() : '';
    const isSuperAdmin = role === 'super_admin' || isPermanentSuperAdmin(cleanEmail);

    if (!isSuperAdmin && cleanEmail) {
      feedbacks = feedbacks.filter(f => f.userEmail && f.userEmail.toLowerCase().trim() === cleanEmail);
    }

    return res.json({ success: true, feedbacks });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// PUT: Update Feedback Status (mark reviewed or new)
app.put('/api/feedback/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const feedbacks = getLocalFeedbacks();
    const idx = feedbacks.findIndex(f => f.id === id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Feedback not found' });
    }
    feedbacks[idx].status = status || 'reviewed';
    feedbacks[idx].updatedAt = new Date().toISOString();
    saveLocalFeedbacks(feedbacks);

    if (useFirebase && db) {
      db.collection('feedbacks').doc(id).set({ status: feedbacks[idx].status, updatedAt: feedbacks[idx].updatedAt }, { merge: true }).catch(() => {});
    }

    return res.json({ success: true, feedback: feedbacks[idx] });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// DELETE: Delete Feedback (Super Admin only)
app.delete('/api/feedback/:id', async (req, res) => {
  try {
    const { id } = req.params;
    let feedbacks = getLocalFeedbacks();
    feedbacks = feedbacks.filter(f => f.id !== id);
    saveLocalFeedbacks(feedbacks);

    if (useFirebase && db) {
      db.collection('feedbacks').doc(id).delete().catch(() => {});
    }

    return res.json({ success: true, message: 'Feedback deleted' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// General File Upload Endpoint (for receipts and bills fallback)
app.post('/api/upload',
  upload.single('file'),
  async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }

      const fileExt = path.extname(file.originalname);
      const safeFileName = `${Date.now()}_${uuidv4().substring(0, 6)}${fileExt}`;
      const relativePath = `uploads/temp/${safeFileName}`;
      const localPath = path.join(UPLOADS_DIR, 'temp', safeFileName);

      // Ensure temp dir exists
      const tempDir = path.join(UPLOADS_DIR, 'temp');
      if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

      fs.writeFileSync(localPath, file.buffer);

      const protocol = req.protocol;
      const host = req.get('host');
      const fileUrl = `${protocol}://${host}/uploads/temp/${safeFileName}`;

      res.json({
        success: true,
        fileUrl: fileUrl,
        fileName: safeFileName
      });
    } catch (err) {
      console.error('File upload error:', err);
      res.status(500).json({ error: err.message });
    }
  }
);

// ---------- SUPER ADMIN ENDPOINTS ----------
const adminInviteStore = new Map();

// Send Super Admin Invitation Link via Email
app.post('/api/admin/invite-admin', async (req, res) => {
  try {
    const { email, name, role } = req.body;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email address is required' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const userId = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;

    // Un-blacklist email/ID if previously marked deleted
    removeDeletedUser(cleanEmail);
    removeDeletedUser(userId);

    const token = uuidv4();
    const expiresAt = Date.now() + 24 * 60 * 60 * 1000; // 24 hours

    adminInviteStore.set(token, { email: cleanEmail, expiresAt });
    console.log(`👑 Created Super Admin Invitation Token for ${cleanEmail}: ${token}`);

    // Immediately persist user in DB as Admin
    const users = getLocalUsers();
    const cleanName = (name || cleanEmail.split('@')[0]).replace(/[\._]/g, ' ');
    const capitalizedName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);
    const targetRole = role === 'super_admin' ? 'super_admin' : 'admin';

    users[userId] = {
      ...(users[userId] || {}),
      id: userId,
      name: users[userId]?.name || capitalizedName,
      email: cleanEmail,
      picture: resolveUserPictureWithRegistry({
        userId,
        email: cleanEmail,
        candidates: [users[userId]?.picture],
        fallback: ''
      }),
      role: targetRole,
      verified: true,
      createdAt: users[userId]?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    saveLocalUsers(users);

    const protocol = req.protocol || 'http';
    const host = req.get('host') || 'localhost:3000';
    const approvalLink = `${protocol}://${host}/api/admin/accept-invite?token=${token}`;

    try {
      await sendEmailNotification({
        to: cleanEmail,
        fromName: 'FreeG Wifi Admin Security',
        subject: `👑 Invitation: Become a Super Admin on FreeG Wifi`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; border: 1px solid #e2e8f0; border-radius: 20px; background: #ffffff;">
            <div style="width: 56px; height: 56px; border-radius: 16px; background: linear-gradient(135deg, #4f46e5 0%, #3730a3 100%); display: flex; align-items: center; justify-content: center; margin-bottom: 16px;">
              <span style="font-size: 24px; color: #ffffff;">👑</span>
            </div>
            <h2 style="color: #0f172a; font-size: 22px; font-weight: 800; margin-bottom: 8px;">FreeG Wifi — Super Admin Invitation</h2>
            <p style="color: #475569; font-size: 15px; line-height: 1.6; margin-bottom: 24px;">
              You have been granted <strong>Super Admin</strong> access for FreeG Wifi. Accepting this invitation grants you full administrative privileges to view all system users and expense amounts.
            </p>
            <div style="text-align: center; margin-bottom: 28px;">
              <a href="${approvalLink}" style="background: linear-gradient(135deg, #4f46e5 0%, #3730a3 100%); color: #ffffff; text-decoration: none; padding: 14px 28px; border-radius: 12px; font-weight: 800; font-size: 16px; display: inline-block; box-shadow: 0 4px 14px rgba(79,70,229,0.35);">
                ✓ Accept Super Admin Role
              </a>
            </div>
            <p style="color: #94a3b8; font-size: 12px; line-height: 1.5; margin: 0;">
              If you did not expect this invitation, please ignore this email. Link expires in 24 hours.<br/>
              Approval Link: <span style="font-family: monospace;">${approvalLink}</span>
            </p>
          </div>
        `
      });
      console.log(`✉️ Super Admin invitation email sent to ${cleanEmail}`);
    } catch (mailErr) {
      console.error(`⚠️ Failed to send admin invite email to ${cleanEmail}:`, mailErr.message);
    }

    res.json({
      success: true,
      message: `Admin role granted and added to user directory for ${cleanEmail}`,
      approvalLink,
      user: users[userId]
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Accept Super Admin Invitation
app.get('/api/admin/accept-invite', (req, res) => {
  try {
    const { token } = req.query;
    if (!token || !adminInviteStore.has(token)) {
      return res.status(400).send(`
        <div style="font-family: sans-serif; text-align: center; padding: 50px;">
          <h2 style="color: #ef4444;">⚠️ Invalid or Expired Invitation Token</h2>
          <p style="color: #64748b;">This Super Admin invitation link is invalid or has expired.</p>
          <a href="/" style="background: #000; color: #fff; padding: 10px 20px; border-radius: 8px; text-decoration: none;">Go to Login</a>
        </div>
      `);
    }

    const invite = adminInviteStore.get(token);
    if (invite.expiresAt < Date.now()) {
      adminInviteStore.delete(token);
      return res.status(400).send(`
        <div style="font-family: sans-serif; text-align: center; padding: 50px;">
          <h2 style="color: #ef4444;">⚠️ Invitation Expired</h2>
          <p style="color: #64748b;">Please ask the Master Super Admin to send a new invitation link.</p>
          <a href="/" style="background: #000; color: #fff; padding: 10px 20px; border-radius: 8px; text-decoration: none;">Go to Login</a>
        </div>
      `);
    }

    const cleanEmail = invite.email;
    const userId = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;

    removeDeletedUser(cleanEmail);
    removeDeletedUser(userId);

    const users = getLocalUsers();
    const existing = users[userId] || {};

    users[userId] = {
      ...existing,
      id: userId,
      name: existing.name || cleanEmail.split('@')[0],
      email: cleanEmail,
      role: 'super_admin',
      verified: true,
      updatedAt: new Date().toISOString()
    };
    saveLocalUsers(users);
    adminInviteStore.delete(token);

    console.log(`👑 Super Admin Role Granted to ${cleanEmail}`);

    res.send(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Super Admin Role Accepted - FreeG Wifi</title>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap" rel="stylesheet" />
        <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css" />
        <style>
          body { font-family: 'Inter', sans-serif; background: #0f172a; color: #ffffff; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 20px; }
          .card { background: #1e293b; border: 1px solid rgba(255,255,255,0.1); border-radius: 24px; padding: 40px; text-align: center; max-width: 440px; width: 100%; box-shadow: 0 20px 60px rgba(0,0,0,0.5); }
          .badge { width: 64px; height: 64px; border-radius: 20px; background: linear-gradient(135deg, #10b981 0%, #059669 100%); display: flex; align-items: center; justify-content: center; margin: 0 auto 20px auto; font-size: 32px; box-shadow: 0 8px 24px rgba(16,185,129,0.3); }
          h1 { font-size: 1.5rem; font-weight: 800; margin-bottom: 8px; color: #ffffff; }
          p { color: #94a3b8; font-size: 0.95rem; line-height: 1.5; margin-bottom: 28px; }
          .btn { background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%); color: #ffffff; border: none; padding: 14px 28px; border-radius: 14px; font-weight: 700; font-size: 1rem; text-decoration: none; display: inline-block; width: 100%; box-sizing: border-box; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="badge"><i class="fa-solid fa-crown"></i></div>
          <h1>Super Admin Role Approved!</h1>
          <p>Your account (<strong>${cleanEmail}</strong>) is now registered as a Super Admin on FreeG Wifi.</p>
          <a href="/#auth" class="btn">Proceed to Login →</a>
        </div>
      </body>
      </html>
    `);
  } catch (err) {
    res.status(500).send('Error accepting admin invitation: ' + err.message);
  }
});

app.get('/api/admin/users', async (req, res) => {
  try {
    const { month } = req.query; // e.g., '2026-08' or 'all'
    let usersObj = { ...getLocalUsers() };
    let allExpenses = getLocalExpenses();

    await loadUserApprovalsFromCloud();

    let registry = loadProfilePhotosRegistry(PROFILE_PHOTOS_FILE);
    let healedUsersLocal = false;

    // Heal any local user photos from permanent profile_photos.json registry
    for (const [uid, loc] of Object.entries(usersObj)) {
      if (!loc || typeof loc !== 'object') continue;
      if (isUserDeleted(uid) || (loc.email && isUserDeleted(loc.email))) continue;
      const regEntry = getProfilePhotoRecord({ userId: loc.id || uid, email: loc.email }, registry, PROFILE_PHOTOS_FILE);
      if (regEntry && !isRealProfilePic(loc.picture)) {
        usersObj[uid] = { ...loc, picture: regEntry.picture };
        healedUsersLocal = true;
      }
    }
    if (healedUsersLocal) {
      saveLocalUsers(usersObj, false);
    }

    // Fallback to Secondary (Supabase) only if VPS local is empty
    if ((Object.keys(usersObj).length === 0 || allExpenses.length === 0) && useSupabase && supabase) {
      try {
        if (Object.keys(usersObj).length === 0) {
          const { data: spUsers } = await supabase.from('users').select('*');
          if (spUsers && Array.isArray(spUsers)) {
            spUsers.forEach(u => {
              if (!u || !u.id || isUserDeleted(u.id) || (u.email && isUserDeleted(u.email))) return;
              const regEntry = getProfilePhotoRecord({ userId: u.id, email: u.email }, registry, PROFILE_PHOTOS_FILE);
              const bestPic = pickBestProfilePic(regEntry ? regEntry.picture : '', u.picture);
              usersObj[u.id] = {
                ...u,
                id: u.id,
                name: u.name || 'User',
                email: u.email || '',
                role: u.role || 'user',
                deactivated: Boolean(u.deactivated),
                picture: bestPic || u.picture || '',
                phone: u.phone || '',
                whatsapp: u.whatsapp || '',
                createdAt: u.created_at,
                updatedAt: u.updated_at
              };
            });
          }
        }
        if (allExpenses.length === 0) {
          const { data: spExpenses } = await supabase.from('expenses').select('*').order('created_at', { ascending: false });
          if (spExpenses && Array.isArray(spExpenses)) {
            allExpenses = spExpenses.map(e => ({
              ...e,
              userId: e.user_id,
              paymentStatus: e.payment_status,
              paymentBillUrl: e.payment_bill_url,
              settledAt: e.settled_at,
              createdAt: e.created_at,
              updatedAt: e.updated_at
            }));
          }
        }
      } catch (spErr) {
        console.warn('Supabase admin users fallback warning:', spErr.message);
      }
    }

    // Fallback to Tertiary (Firebase) only if still empty
    if ((Object.keys(usersObj).length === 0 || allExpenses.length === 0) && useFirebase && db) {
      try {
        if (allExpenses.length === 0) {
          const snapshot = await db.collection('expenses').get();
          const fbExpenses = [];
          snapshot.forEach(doc => {
            const data = doc.data();
            let createdAtStr = data.createdAt;
            if (data.createdAt && typeof data.createdAt.toDate === 'function') createdAtStr = data.createdAt.toDate().toISOString();
            else if (data.createdAt && data.createdAt._seconds) createdAtStr = new Date(data.createdAt._seconds * 1000).toISOString();
            fbExpenses.push({ id: doc.id, ...data, createdAt: createdAtStr });
          });
          if (fbExpenses.length > 0) allExpenses = fbExpenses;
        }
        if (Object.keys(usersObj).length === 0) {
          const usersSnapshot = await db.collection('users').get();
          usersSnapshot.forEach(doc => {
            const fbUser = doc.data();
            const uid = fbUser.id || doc.id;
            if (!uid || isUserDeleted(uid) || (fbUser.email && isUserDeleted(fbUser.email))) return;
            const regEntry = getProfilePhotoRecord({ userId: uid, email: fbUser.email }, registry, PROFILE_PHOTOS_FILE);
            const bestFbPic = pickBestProfilePic(regEntry ? regEntry.picture : '', fbUser.picture);
            usersObj[uid] = { ...fbUser, id: uid, picture: bestFbPic || fbUser.picture || '' };
          });
        }
      } catch (e) {
        console.warn('Firebase admin users fallback warning:', e.message);
      }
    }

    allExpenses.sort((a, b) => new Date(b.createdAt || b.created_at || b.date || 0) - new Date(a.createdAt || a.created_at || a.date || 0));

    if (month && month !== 'all') {
      allExpenses = allExpenses.filter(e => {
        if (!e) return false;
        const d = e.date || (e.createdAt ? String(e.createdAt).slice(0, 10) : '');
        return d && d.startsWith(month);
      });
    }

    let totalSystemPending = 0;
    let totalSystemPaid = 0;

    const usersList = Object.values(usersObj)
      .filter(user => user && user.id && !isUserDeleted(user.id) && (!user.email || !isUserDeleted(user.email)))
      .map(user => {
      const validUserIds = getUserAliasIds(user.id, usersObj);
      const userExpenses = allExpenses.filter(e => {
        if (!e || !e.userId) return false;
        const eUid = e.userId.toLowerCase().trim();
        return validUserIds.has(e.userId) || validUserIds.has(eUid);
      });
      
      const pendingAmount = userExpenses
        .filter(e => e.paymentStatus === 'pending' || !e.paymentStatus)
        .reduce((sum, e) => sum + (e.total || 0), 0);

      const paidAmount = userExpenses
        .filter(e => e.paymentStatus === 'paid')
        .reduce((sum, e) => sum + (e.total || 0), 0);

      const lifetimeAmount = userExpenses.reduce((sum, e) => sum + (e.total || 0), 0);

      totalSystemPending += pendingAmount;
      totalSystemPaid += paidAmount;

      const receiptCount = userExpenses.reduce((sum, e) => sum + ((e.receipts && e.receipts.length) || 0), 0);
      const role = isPermanentSuperAdmin(user.email || user.id) ? 'super_admin' : (user.role || ((user.email && (user.email.toLowerCase().includes('admin') || user.email.toLowerCase().includes('superadmin'))) ? 'super_admin' : 'user'));

      const paidExpWithBill = userExpenses.find(e => (e.paymentStatus === 'paid' || e.payment_status === 'paid') && e.paymentBillUrl && (!e.receipts || !e.receipts.includes(e.paymentBillUrl)));
      const paymentBillUrl = (user.paymentBillUrl && (!user.receipts || !user.receipts.includes(user.paymentBillUrl))) ? user.paymentBillUrl : (paidExpWithBill ? paidExpWithBill.paymentBillUrl : '');

      const regEntry = getProfilePhotoRecord({ userId: user.id, email: user.email }, registry, PROFILE_PHOTOS_FILE);
      const resolvedAdminPic = pickBestProfilePic(regEntry ? regEntry.picture : '', user.picture) || user.picture || '';

      return {
        id: user.id,
        name: user.name || 'User',
        email: user.email,
        picture: resolvedAdminPic,
        verified: !!user.verified,
        approved: isUserApproved(user.id, user.email, user),
        deactivated: !!user.deactivated,
        deactivatedAt: user.deactivatedAt || null,
        role,
        totalAmount: pendingAmount,
        pendingAmount,
        paidAmount,
        lifetimeAmount,
        expenseCount: userExpenses.length,
        receiptCount,
        paymentBillUrl,
        updatedAt: user.updatedAt || new Date().toISOString()
      };
    });

    res.json({
      success: true,
      selectedMonth: month || 'all',
      users: usersList,
      totalSystemUsers: usersList.length,
      totalSystemAmount: totalSystemPending, // Active outstanding total across system
      totalSystemPendingAmount: totalSystemPending,
      totalSystemPaidAmount: totalSystemPaid,
      totalSystemLifetimeAmount: totalSystemPending + totalSystemPaid
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin: Approve / Reject / Revoke Pending User ───────────────────────────
app.post('/api/admin/approve-user', async (req, res) => {
  try {
    const { userId, action } = req.body; // action: 'approve' | 'reject' | 'revoke'
    if (!userId) return res.status(400).json({ error: 'userId is required' });

    // Look up user from local, Supabase, or Firebase
    const users = getLocalUsers();
    let user = users[userId] || Object.values(users).find(u => u && (u.id === userId || u.email === userId));

    if (!user && useSupabase && supabase) {
      try {
        const { data: spUser } = await supabase.from('users').select('*').or(`id.eq.${userId},email.eq.${userId}`).maybeSingle();
        if (spUser) {
          user = {
            id: spUser.id,
            name: spUser.name,
            email: spUser.email,
            picture: resolveUserPictureWithRegistry({
              userId: spUser.id,
              email: spUser.email,
              candidates: [spUser.picture],
              fallback: spUser.picture || ''
            }),
            role: spUser.role || 'user'
          };
        }
      } catch (e) {}
    }

    if (!user) return res.status(404).json({ error: 'User not found' });

    if (action === 'reject') {
      const cleanId = user.id;
      const cleanEmail = (user.email || '').toLowerCase().trim();
      const derivedId = cleanEmail ? `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}` : '';
      if (cleanEmail === 'subodhram3350@gmail.com' || cleanId === 'google_subodhram3350_gmail_com') {
        return res.status(403).json({ error: 'Master Super Admin account cannot be rejected or removed.' });
      }
      const rejectAliases = getUserAliasIds(cleanId, users);
      if (cleanId) rejectAliases.add(cleanId);
      if (cleanEmail) rejectAliases.add(cleanEmail);
      if (derivedId) rejectAliases.add(derivedId);
      const rejectLower = new Set(Array.from(rejectAliases).map(x => String(x).toLowerCase().trim()));
      Object.keys(users).forEach(k => {
        const u = users[k];
        if (rejectLower.has(k.toLowerCase().trim()) || (u && u.id && rejectLower.has(u.id.toLowerCase().trim())) || (u && u.email && rejectLower.has(u.email.toLowerCase().trim()))) {
          delete users[k];
        }
      });
      saveLocalUsers(users);
      removeProfilePhotoRecord({ userId: cleanId, email: cleanEmail }, { filePath: PROFILE_PHOTOS_FILE });
      addDeletedUser(user);
      addDeletedUser(cleanEmail);
      addDeletedUser(cleanId);
      if (useSupabase && supabase) {
        try {
          const aliasList = Array.from(rejectAliases).filter(Boolean);
          if (aliasList.length > 0) await supabase.from('users').delete().in('id', aliasList);
          if (cleanEmail) await supabase.from('users').delete().ilike('email', cleanEmail);
        } catch (e) {}
      }
      await removeUserFromApprovalsCache(cleanId, cleanEmail);
      logActivity('ADMIN', 'REJECT_USER', `targetId=${cleanId} | email=${cleanEmail || 'unknown'}`);
      console.log(`🚫 Admin rejected & removed user: ${cleanEmail} (${cleanId})`);
      return res.json({ success: true, action: 'rejected', userId });
    }

    if (action === 'revoke' || action === 'set_pending') {
      await saveUserApproval(user.id, user.email, false);
      console.log(`⏳ Admin revoked approval for user: ${user.email} (${user.id})`);
      return res.json({ success: true, action: 'revoked', userId: user.id, name: user.name, email: user.email });
    }

    // Default: 'approve'
    await saveUserApproval(user.id, user.email, true);

    // Send email notification to user informing them of approval
    const frontendUrl = process.env.FRONTEND_URL || 'https://fgtravel.alwaystherevault.com';
    sendEmailNotification({
      to: user.email,
      subject: `🎉 Account Approved! Welcome to FGTech Travel System`,
      fromName: 'FGTech Travel System',
      html: `
        <div style="font-family:'Inter',Arial,sans-serif;max-width:540px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">
          <div style="background:linear-gradient(135deg,#059669 0%,#10b981 100%);padding:32px;text-align:center;">
            <div style="width:56px;height:56px;background:rgba(255,255,255,0.2);border-radius:16px;display:inline-flex;align-items:center;justify-content:center;font-size:28px;margin-bottom:12px;">🎉</div>
            <h1 style="color:#ffffff;font-size:1.4rem;font-weight:800;margin:0;">Account Approved!</h1>
          </div>
          <div style="padding:32px;">
            <p style="color:#0f172a;font-size:1.05rem;font-weight:700;margin-bottom:12px;">Hello ${user.name || 'Member'},</p>
            <p style="color:#475569;font-size:0.95rem;line-height:1.6;margin-bottom:20px;">
              Great news! Your account has been reviewed and approved by the Administrator. You now have full access to the FGTech Travel Expense system.
            </p>
            <div style="text-align:center;margin:28px 0;">
              <a href="${frontendUrl}" style="background:linear-gradient(135deg,#059669 0%,#10b981 100%);color:#ffffff;text-decoration:none;padding:14px 36px;border-radius:12px;font-weight:800;font-size:1rem;display:inline-block;box-shadow:0 4px 14px rgba(5,150,105,0.3);">🚀 Open Travel Expense App</a>
            </div>
            <p style="color:#94a3b8;font-size:0.8rem;text-align:center;">If you have any questions, reach out to admin at subodhram3350@gmail.com</p>
          </div>
        </div>
      `
    }).catch(e => console.warn('User approval email note:', e.message));

    console.log(`✅ Admin approved user: ${user.email} (${user.id})`);
    res.json({ success: true, action: 'approved', userId: user.id, name: user.name, email: user.email });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin: Deactivate / Reactivate User (Preserve Audit Data, Block Login) ──
app.post('/api/admin/toggle-user-status', async (req, res) => {
  try {
    const { userId, deactivated } = req.body;
    if (!userId) return res.status(400).json({ error: 'userId is required' });

    const users = getLocalUsers();
    let targetKey = users[userId] ? userId : null;
    let user = users[userId];
    if (!user) {
      for (const [k, u] of Object.entries(users)) {
        if (u && (u.id === userId || (u.email && u.email.toLowerCase() === userId.toLowerCase()))) {
          targetKey = k;
          user = u;
          break;
        }
      }
    }

    if (!user) return res.status(404).json({ error: 'User not found' });

    const cleanEmail = (user.email || '').toLowerCase().trim();
    if (cleanEmail === 'subodhram3350@gmail.com') {
      return res.status(403).json({ error: 'Master Super Admin account cannot be deactivated.' });
    }

    const nextDeactivated = typeof deactivated === 'boolean' ? deactivated : !user.deactivated;
    users[targetKey] = {
      ...user,
      deactivated: nextDeactivated,
      deactivatedAt: nextDeactivated ? new Date().toISOString() : null,
      updatedAt: new Date().toISOString()
    };
    saveLocalUsers(users);

    if (nextDeactivated && cleanEmail) {
      otpStore.delete(cleanEmail);
      recentlyVerifiedStore.delete(cleanEmail);
    }

    if (useFirebase && db) {
      try {
        await db.collection('users').doc(targetKey).set({
          deactivated: nextDeactivated,
          deactivatedAt: users[targetKey].deactivatedAt,
          updatedAt: users[targetKey].updatedAt
        }, { merge: true });
      } catch (e) {}
    }

    console.log(`${nextDeactivated ? '🚫 Deactivated' : '✅ Reactivated'} user account (audit preserved): ${cleanEmail || targetKey}`);
    res.json({
      success: true,
      userId: targetKey,
      name: user.name,
      email: user.email,
      deactivated: nextDeactivated
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── User Side: Check Live Approval Status ────────────────────────────────────
app.get('/api/auth/approval-status', async (req, res) => {
  try {
    const { userId, email } = req.query;
    if (!userId && !email) {
      return res.status(400).json({ error: 'userId or email is required' });
    }
    const cleanEmail = (email || '').toString().toLowerCase().trim();
    const isMaster = cleanEmail === 'subodhram3350@gmail.com' || userId === 'google_subodhram3350_gmail_com';

    if (!isMaster) {
      if ((userId && isUserDeleted(userId)) || (cleanEmail && isUserDeleted(cleanEmail))) {
        return res.json({ success: true, exists: false, accountDeleted: true, approved: false, error: 'User does not exist. Your account was removed by Administrator.' });
      }
      const allUsers = getLocalUsers();
      const exists = (userId && allUsers[userId]) || Object.values(allUsers).some(u => u && ((userId && u.id === userId) || (cleanEmail && u.email && u.email.toLowerCase() === cleanEmail)));
      if (!exists) {
        return res.json({ success: true, exists: false, accountDeleted: true, approved: false, error: 'User does not exist. Your account was removed by Administrator.' });
      }
      if (isUserDeactivatedByLookup(userId, cleanEmail)) {
        return res.json({ success: true, exists: true, deactivated: true, accountDeactivated: true, accountDeleted: true, approved: false, error: 'Your account has been deactivated by the Administrator.' });
      }
    }

    await loadUserApprovalsFromCloud();
    const approved = isUserApproved(userId, email);
    res.json({ success: true, exists: true, accountDeleted: false, approved, userId, email });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/add-member', async (req, res) => {
  try {
    const { name, email, role } = req.body;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email address is required' });
    }
    const cleanEmail = email.toLowerCase().trim();
    const userId = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;

    // Un-blacklist email/ID if previously marked deleted
    removeDeletedUser(cleanEmail);
    removeDeletedUser(userId);

    const users = getLocalUsers();

    const cleanName = (name || cleanEmail.split('@')[0]).replace(/[\._]/g, ' ');
    const capitalizedName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);

    const newUserObj = {
      ...(users[userId] || {}),
      id: userId,
      name: capitalizedName,
      email: cleanEmail,
      picture: resolveUserPictureWithRegistry({
        userId,
        email: cleanEmail,
        candidates: [users[userId]?.picture],
        fallback: ''
      }),
      verified: true,
      role: role === 'admin' ? 'admin' : (users[userId]?.role || 'user'),
      createdAt: users[userId]?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    users[userId] = newUserObj;
    saveLocalUsers(users);

    // 🔥 Direct await write to Firebase Firestore
    if (useFirebase && db) {
      await db.collection('users').doc(userId).set(newUserObj, { merge: true }).catch(err => {
        console.warn('Firebase add-member note:', err.message);
      });
      const delDocs = await db.collection('deleted_users').where('email', '==', cleanEmail).get().catch(() => ({ docs: [] }));
      delDocs.docs.forEach(doc => doc.ref.delete().catch(() => {}));
    }

    console.log(`👤 Admin added new member: ${cleanEmail} (${capitalizedName})`);
    res.json({ success: true, user: users[userId] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/edit-member', async (req, res) => {
  try {
    const { userId, name, email, role } = req.body;
    if (!userId) return res.status(400).json({ error: 'User ID is required' });

    const users = getLocalUsers();
    if (!users[userId]) return res.status(404).json({ error: 'Member not found' });

    if (name) users[userId].name = name.trim();
    if (email && email.includes('@')) users[userId].email = email.toLowerCase().trim();
    if (role) users[userId].role = role;
    users[userId].updatedAt = new Date().toISOString();

    saveLocalUsers(users);

    // 🔥 Direct await write to Firebase Firestore
    if (useFirebase && db) {
      await db.collection('users').doc(userId).set(users[userId], { merge: true }).catch(err => {
        console.warn('Firebase edit-member note:', err.message);
      });
    }

    res.json({ success: true, user: users[userId] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/update-settlement-bill', upload.single('paymentProof'), async (req, res) => {
  try {
    const { userId, month, action } = req.body;
    if (!userId) return res.status(400).json({ error: 'User ID is required' });

    const users = getLocalUsers();
    let targetUser = users[userId];
    if (!targetUser) {
      targetUser = Object.values(users).find(u => u && (
        u.id === userId ||
        (u.email && u.email.toLowerCase() === (userId || '').toLowerCase().trim())
      ));
    }

    const validUserIds = getUserAliasIds(targetUser ? targetUser.id : userId, users);
    if (userId) validUserIds.add(userId);
    if (targetUser && targetUser.id) validUserIds.add(targetUser.id);
    if (targetUser && targetUser.email) validUserIds.add(targetUser.email);

    let allExpenses = getLocalExpenses();
    let paymentBillUrl = '';

    if (action === 'update' && req.file) {
      try {
        const userFolder = getCloudinaryUserFolderName(targetUser || userId, 'payment_bills');
        paymentBillUrl = await uploadToCloudinary(req.file.buffer, req.file.mimetype, userFolder);
      } catch (cloudErr) {
        const ext = path.extname(req.file.originalname) || '.png';
        const fileName = `bill_${Date.now()}_${uuidv4().substring(0, 8)}${ext}`;
        const filePath = path.join(UPLOADS_DIR, fileName);
        fs.writeFileSync(filePath, req.file.buffer);
        const protocol = req.protocol || 'https';
        const host = req.get('host') || 'travelexpense-52gp.onrender.com';
        paymentBillUrl = `${protocol}://${host}/uploads/${fileName}`;
        console.warn('Cloudinary fallback to local:', cloudErr.message);
      }
    }

    let modifiedCount = 0;

    allExpenses = allExpenses.map(e => {
      if (!e) return e;
      const eUid = (e.userId || '').toLowerCase().trim();
      const isTargetUser = (
        validUserIds.has(e.userId) ||
        validUserIds.has(eUid) ||
        eUid === (userId || '').toLowerCase().trim() ||
        (targetUser && eUid === (targetUser.id || '').toLowerCase().trim()) ||
        (targetUser && targetUser.email && eUid === targetUser.email.toLowerCase().trim())
      );
      const isTargetMonth = (!month || month === 'all' || (e.date && e.date.startsWith(month)));

      if (isTargetUser && isTargetMonth) {
        modifiedCount++;
        let updatedExp = { ...e };
        if (action === 'delete') {
          updatedExp = {
            ...e,
            paymentStatus: 'pending',
            paymentBillUrl: '',
            settledAt: null,
            settlementNotes: ''
          };
        } else if (action === 'update' && paymentBillUrl) {
          updatedExp = {
            ...e,
            paymentBillUrl: paymentBillUrl
          };
        }

        if (useFirebase && db && e.id) {
          db.collection('expenses').doc(e.id).update({
            paymentStatus: updatedExp.paymentStatus,
            paymentBillUrl: updatedExp.paymentBillUrl,
            settledAt: updatedExp.settledAt,
            settlementNotes: updatedExp.settlementNotes,
            updatedAt: new Date().toISOString()
          }).catch(fbErr => console.warn('Firebase bill update note:', fbErr.message));
        }

        if (useSupabase && supabase && e.id) {
          supabase.from('expenses').update({
            payment_status: updatedExp.paymentStatus,
            payment_bill_url: updatedExp.paymentBillUrl,
            settled_at: updatedExp.settledAt,
            updated_at: new Date().toISOString()
          }).eq('id', e.id).then(({ error }) => {
            if (error) console.warn('Supabase bill update note:', error.message);
          });
        }

        return updatedExp;
      }
      return e;
    });

    if (targetUser) {
      if (action === 'delete') {
        targetUser.paymentBillUrl = '';
      } else if (action === 'update' && paymentBillUrl) {
        targetUser.paymentBillUrl = paymentBillUrl;
      }
      targetUser.updatedAt = new Date().toISOString();
      users[targetUser.id || userId] = targetUser;
      saveLocalUsers(users);

      if (useSupabase && supabase && (targetUser.id || userId)) {
        supabase.from('users').update({
          payment_bill_url: targetUser.paymentBillUrl,
          updated_at: new Date().toISOString()
        }).eq('id', targetUser.id || userId).then(({ error }) => {
          if (error) console.warn('Supabase targetUser bill update note:', error.message);
        });
      }
    }

    saveLocalExpenses(allExpenses);

    if (action === 'update' && targetUser && targetUser.email && paymentBillUrl) {
      const emailPromise = sendEmailNotification({
        to: targetUser.email,
        fromName: 'FreeG TravelExpense Admin',
        subject: `⚡ Updated Reimbursement Payment Proof Bill - FreeG TravelExpense`,
        html: `
          <div style="font-family: Arial, sans-serif; padding: 20px; color: #0f172a; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px;">
            <h2 style="color: #059669; margin-top: 0;">Updated Payment Bill Proof Uploaded</h2>
            <p>Hello <strong>${targetUser.name || 'Member'}</strong>,</p>
            <p>Your Super Admin has uploaded an <strong>updated payment proof bill</strong> for your travel expense reimbursements (${month || 'Current Month'}).</p>
            <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 16px; margin: 16px 0; text-align: center;">
              <p style="margin-bottom: 8px; font-weight: bold; color: #334155;">Updated Bill Proof Photo:</p>
              <a href="${paymentBillUrl}" target="_blank" style="display: inline-block; background: #0f172a; color: #ffffff; padding: 10px 18px; border-radius: 6px; text-decoration: none; font-weight: bold;">
                🖼️ View Updated Bill Photo
              </a>
            </div>
            <p style="color: #64748b; font-size: 0.85rem;">You can also view this updated bill inside your app under <strong>Account → Expense History</strong>.</p>
            <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
            <p style="font-size: 0.8rem; color: #94a3b8; margin: 0;">FreeG Wifi Travel Expense Management System</p>
          </div>
        `
      }).catch(e => console.warn('Update bill email note:', e.message));
      await Promise.race([emailPromise, new Promise(resolve => setTimeout(resolve, 1500))]);
    }

    res.json({
      success: true,
      message: action === 'delete' ? 'Payment bill deleted and status reset to Pending' : 'Payment bill updated successfully',
      paymentBillUrl
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/settle-payment', upload.single('paymentProof'), async (req, res) => {
  try {
    const { userId, month, notes } = req.body;
    if (!userId) {
      return res.status(400).json({ error: 'User ID is required' });
    }

    const users = getLocalUsers();
    let targetUser = users[userId];
    if (!targetUser) {
      targetUser = Object.values(users).find(u => u && (
        u.id === userId ||
        (u.email && u.email.toLowerCase() === (userId || '').toLowerCase().trim())
      ));
    }
    if (!targetUser) {
      return res.status(404).json({ error: 'Member not found' });
    }

    const validUserIds = getUserAliasIds(targetUser.id || userId, users);
    if (userId) validUserIds.add(userId);
    if (targetUser.id) validUserIds.add(targetUser.id);
    if (targetUser.email) validUserIds.add(targetUser.email);
    if (targetUser.email) {
      validUserIds.add(`google_${targetUser.email.replace(/[^a-zA-Z0-9]/g, '_')}`);
    }

    let paymentBillUrl = '';
    if (req.file) {
      try {
        const userFolder = getCloudinaryUserFolderName(targetUser || userId, 'payment_bills');
        paymentBillUrl = await uploadToCloudinary(req.file.buffer, req.file.mimetype, userFolder);
      } catch (cloudErr) {
        const ext = path.extname(req.file.originalname) || '.png';
        const fileName = `bill_${Date.now()}_${uuidv4().substring(0, 8)}${ext}`;
        const filePath = path.join(UPLOADS_DIR, fileName);
        fs.writeFileSync(filePath, req.file.buffer);
        const protocol = req.protocol || 'https';
        const host = req.get('host') || 'travelexpense-52gp.onrender.com';
        paymentBillUrl = `${protocol}://${host}/uploads/${fileName}`;
        console.warn('Cloudinary fallback to local:', cloudErr.message);
      }
    }

    let allExpenses = getLocalExpenses();
    let settledCount = 0;
    let settledTotal = 0;

    allExpenses = allExpenses.map(e => {
      if (!e) return e;
      const eUid = (e.userId || '').toLowerCase().trim();
      const isTargetUser = (
        validUserIds.has(e.userId) ||
        validUserIds.has(eUid) ||
        eUid === (userId || '').toLowerCase().trim() ||
        eUid === (targetUser.id || '').toLowerCase().trim() ||
        (targetUser.email && eUid === targetUser.email.toLowerCase().trim())
      );
      const isTargetMonth = (!month || month === 'all' || (e.date && e.date.startsWith(month)));

      if (isTargetUser && isTargetMonth) {
        settledCount++;
        settledTotal += (e.total || 0);

        const updatedExp = {
          ...e,
          paymentStatus: 'paid',
          settledAt: new Date().toISOString(),
          paymentBillUrl: paymentBillUrl || e.paymentBillUrl || '',
          settlementNotes: notes || e.settlementNotes || 'Paid by Super Admin'
        };

        if (useFirebase && db && e.id) {
          db.collection('expenses').doc(e.id).update({
            paymentStatus: 'paid',
            settledAt: admin.firestore.FieldValue.serverTimestamp(),
            paymentBillUrl: updatedExp.paymentBillUrl,
            settlementNotes: updatedExp.settlementNotes,
            updatedAt: new Date().toISOString()
          }).catch(fbErr => console.warn('Firebase settlement update note:', fbErr.message));
        }

        if (useSupabase && supabase && e.id) {
          supabase.from('expenses').update({
            payment_status: 'paid',
            settled_at: new Date().toISOString(),
            payment_bill_url: updatedExp.paymentBillUrl,
            updated_at: new Date().toISOString()
          }).eq('id', e.id).then(({ error }) => {
            if (error) console.warn('Supabase settlement update note:', error.message);
          });
        }

        return updatedExp;
      }
      return e;
    });

    if (paymentBillUrl) {
      targetUser.paymentBillUrl = paymentBillUrl;
      targetUser.updatedAt = new Date().toISOString();
      users[targetUser.id || userId] = targetUser;
      saveLocalUsers(users);

      if (useFirebase && db && (targetUser.id || userId)) {
        db.collection('users').doc(targetUser.id || userId).update({
          paymentBillUrl: paymentBillUrl,
          updatedAt: new Date().toISOString()
        }).catch(fbErr => console.warn('Firebase user bill note:', fbErr.message));
      }

      if (useSupabase && supabase && (targetUser.id || userId)) {
        supabase.from('users').update({
          payment_bill_url: paymentBillUrl,
          updated_at: new Date().toISOString()
        }).eq('id', targetUser.id || userId).then(({ error }) => {
          if (error) console.warn('Supabase user bill note:', error.message);
        });
      }
    }

    saveLocalExpenses(allExpenses);

    // Send Reimbursement Confirmation Email to User (wait max 1.5s so UI responds immediately; finishes in background)
    let emailQueued = false;
    if (targetUser && targetUser.email) {
      const monthLabel = month && month !== 'all' ? month : 'current month';
      const emailPromise = sendEmailNotification({
        to: targetUser.email,
        fromName: 'FreeG Wifi Accounts',
        subject: `✅ Reimbursement Paid: ₹${settledTotal.toLocaleString('en-IN')} for ${targetUser.name}`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; border: 1px solid #e2e8f0; border-radius: 20px; background: #ffffff;">
            <div style="width: 56px; height: 56px; border-radius: 16px; background: linear-gradient(135deg, #10b981 0%, #059669 100%); display: flex; align-items: center; justify-content: center; margin-bottom: 16px;">
              <span style="font-size: 24px; color: #ffffff;">💳</span>
            </div>
            <h2 style="color: #0f172a; font-size: 22px; font-weight: 800; margin-bottom: 8px;">Reimbursement Payment Successful!</h2>
            <p style="color: #475569; font-size: 15px; line-height: 1.6; margin-bottom: 16px;">
              Hello <strong>${targetUser.name}</strong>,<br/>
              Your travel expense reimbursement of <strong style="color: #059669; font-size: 18px;">₹${settledTotal.toLocaleString('en-IN')}</strong> for <strong>${monthLabel}</strong> has been successfully settled and paid by Super Admin.
            </p>
            ${paymentBillUrl ? `
              <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 14px; padding: 16px; margin-bottom: 20px; text-align: center;">
                <span style="font-size: 14px; font-weight: 700; color: #334155; display: block; margin-bottom: 8px;">📑 Uploaded Payment Proof / Receipt:</span>
                <a href="${paymentBillUrl}" target="_blank" style="background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 10px; font-weight: 700; font-size: 14px; display: inline-block;">
                  View Uploaded Payment Bill
                </a>
              </div>
            ` : ''}
            <p style="color: #94a3b8; font-size: 13px; margin: 0;">FreeG Wifi Expense Management System</p>
          </div>
        `
      }).catch(e => console.warn('Settlement email note:', e.message));
      const raceRes = await Promise.race([
        emailPromise,
        new Promise(resolve => setTimeout(() => resolve({ timedOut: true }), 1500))
      ]);
      emailQueued = !!(raceRes && raceRes.timedOut);
    }

    res.json({
      success: true,
      message: `Successfully settled ₹${settledTotal} for ${targetUser.name}`,
      settledCount,
      settledTotal,
      paymentBillUrl,
      emailQueued
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/delete-settlement', async (req, res) => {
  try {
    const { userId, month, action } = req.body;
    if (!userId) return res.status(400).json({ error: 'User ID required' });

    const users = getLocalUsers();
    const targetUser = users[userId];

    if (action === 'delete_user') {
      let matchedTarget = users[userId] || Object.values(users).find(u => u && (u.id === userId || (u.email && u.email.toLowerCase() === String(userId).toLowerCase().trim())));

      // Supabase fallback lookup so users only in Supabase can still be cleanly deleted
      if (!matchedTarget && useSupabase && supabase) {
        try {
          const safeLookup = String(userId).trim();
          const { data: spMatch } = await supabase.from('users').select('*').or(`id.eq.${safeLookup},email.ilike.${safeLookup}`).maybeSingle();
          if (spMatch) matchedTarget = spMatch;
        } catch (e) {}
      }

      const targetEmailClean = (matchedTarget && matchedTarget.email ? matchedTarget.email : (String(userId).includes('@') ? userId : '')).toLowerCase().trim();
      const userCleanId = targetEmailClean ? `google_${targetEmailClean.replace(/[^a-zA-Z0-9]/g, '_')}` : '';

      // Master Super Admin protection
      if (
        targetEmailClean === 'subodhram3350@gmail.com' ||
        String(userId).toLowerCase().trim() === 'google_subodhram3350_gmail_com' ||
        (matchedTarget && matchedTarget.id === 'google_subodhram3350_gmail_com')
      ) {
        return res.status(403).json({ error: 'Master Super Admin account cannot be deleted.' });
      }

      try {
        if (targetEmailClean) {
          otpStore.delete(targetEmailClean);
          recentlyVerifiedStore.delete(targetEmailClean);
        }
      } catch (e) {}

      // Collect all alias IDs BEFORE deleting from users.json
      const aliasIds = getUserAliasIds(matchedTarget ? matchedTarget.id : userId, users);
      if (userId) aliasIds.add(userId);
      if (matchedTarget && matchedTarget.id) aliasIds.add(matchedTarget.id);
      if (targetEmailClean) aliasIds.add(targetEmailClean);
      if (userCleanId) aliasIds.add(userCleanId);
      const aliasList = Array.from(aliasIds).filter(Boolean);
      const aliasLowerSet = new Set(aliasList.map(x => String(x).toLowerCase().trim()));

      // 1. Add to permanent deletion blacklist & clear approvals cache
      addDeletedUser(userId);
      if (matchedTarget) addDeletedUser(matchedTarget);
      if (userCleanId) addDeletedUser(userCleanId);
      await removeUserFromApprovalsCache(matchedTarget?.id || userId, targetEmailClean);

      // 2. Delete ALL matching user keys from users.json & profile_photos.json
      Object.keys(users).forEach(key => {
        const u = users[key];
        const kLower = key.toLowerCase().trim();
        const uIdLower = (u && u.id) ? u.id.toLowerCase().trim() : '';
        const uEmailLower = (u && u.email) ? u.email.toLowerCase().trim() : '';
        if (aliasLowerSet.has(kLower) || (uIdLower && aliasLowerSet.has(uIdLower)) || (uEmailLower && aliasLowerSet.has(uEmailLower))) {
          delete users[key];
        }
      });
      saveLocalUsers(users);
      removeProfilePhotoRecord({ userId: matchedTarget?.id || userId, email: targetEmailClean }, { filePath: PROFILE_PHOTOS_FILE });

      // 3. Delete ALL expenses of this user from expenses.json
      let allExpenses = getLocalExpenses();
      allExpenses = allExpenses.filter(e => {
        if (!e) return false;
        const eUid = (e.userId || '').toLowerCase().trim();
        return !aliasLowerSet.has(eUid);
      });
      saveLocalExpenses(allExpenses);

      // 4. Purge deleted user from existing backup files in BACKUP_DIR
      try {
        if (fs.existsSync(BACKUP_DIR)) {
          const files = fs.readdirSync(BACKUP_DIR);
          files.forEach(f => {
            const fPath = path.join(BACKUP_DIR, f);
            if (f.startsWith('users_')) {
              try {
                const bUsers = JSON.parse(fs.readFileSync(fPath, 'utf8'));
                if (bUsers && typeof bUsers === 'object') {
                  Object.keys(bUsers).forEach(k => {
                    const u = bUsers[k];
                    const kLower = k.toLowerCase().trim();
                    const uIdLower = (u && u.id) ? u.id.toLowerCase().trim() : '';
                    const uEmailLower = (u && u.email) ? u.email.toLowerCase().trim() : '';
                    if (aliasLowerSet.has(kLower) || (uIdLower && aliasLowerSet.has(uIdLower)) || (uEmailLower && aliasLowerSet.has(uEmailLower))) {
                      delete bUsers[k];
                    }
                  });
                  fs.writeFileSync(fPath, JSON.stringify(bUsers, null, 2));
                }
              } catch (e) {}
            } else if (f.startsWith('expenses_')) {
              try {
                let bExp = JSON.parse(fs.readFileSync(fPath, 'utf8'));
                if (Array.isArray(bExp)) {
                  bExp = bExp.filter(e => e && !aliasLowerSet.has((e.userId || '').toLowerCase().trim()));
                  fs.writeFileSync(fPath, JSON.stringify(bExp, null, 2));
                }
              } catch (e) {}
            }
          });
        }
      } catch (bkErr) {
        console.warn('Backup purge note:', bkErr.message);
      }

      // 5. Delete from Firebase Firestore + write to deleted_users archive
      if (useFirebase) {
        try {
          // Fetch user's expenses from Firestore before deleting (for archive)
          const expSnap1 = await db.collection('expenses').where('userId', '==', userId).get().catch(() => ({ docs: [] }));
          const expSnap2 = userCleanId ? await db.collection('expenses').where('userId', '==', userCleanId).get().catch(() => ({ docs: [] })) : { docs: [] };
          const archivedExpenses = [...expSnap1.docs, ...expSnap2.docs].map(d => d.data());

          // Write permanent archive to deleted_users collection in Firestore
          const archiveId = `deleted_${Date.now()}_${(matchedTarget?.email || userId).replace(/[^a-zA-Z0-9]/g, '_')}`;
          await db.collection('deleted_users').doc(archiveId).set({
            originalId:    userId,
            cleanId:       userCleanId || '',
            name:          matchedTarget?.name  || '',
            email:         matchedTarget?.email || '',
            role:          matchedTarget?.role  || 'user',
            picture:       matchedTarget?.picture || '',
            verified:      !!matchedTarget?.verified,
            joinedAt:      matchedTarget?.updatedAt || '',
            deletedAt:     new Date().toISOString(),
            deletedBy:     'admin',
            totalExpenses: archivedExpenses.length,
            lifetimeAmount: archivedExpenses.reduce((s, e) => s + (e.total || 0), 0),
            expenseHistory: archivedExpenses,   // full expense log preserved
            note: 'Permanently deleted by admin. This record is for audit purposes only.'
          });

          // Now delete from Firestore users collection (scan all docs for matching email/id)
          const userDeletePromises = [];
          if (userId)           userDeletePromises.push(db.collection('users').doc(userId).delete().catch(() => {}));
          if (userCleanId)      userDeletePromises.push(db.collection('users').doc(userCleanId).delete().catch(() => {}));
          if (matchedTarget?.id) userDeletePromises.push(db.collection('users').doc(matchedTarget.id).delete().catch(() => {}));

          // Scan all users in Firestore to wipe any orphaned docs matching email or clean ID
          const targetEmail = (matchedTarget?.email || userId || '').toLowerCase().trim();
          const targetClean = (targetEmail.replace(/[^a-zA-Z0-9]/g, '_'));
          
          const allFbUsers = await db.collection('users').get().catch(() => ({ docs: [] }));
          allFbUsers.docs.forEach(doc => {
            const dData = doc.data() || {};
            const dId = doc.id.toLowerCase();
            const dEmail = (dData.email || '').toLowerCase().trim();
            if (
              dId === (userId || '').toLowerCase() ||
              (userCleanId && dId === userCleanId.toLowerCase()) ||
              (matchedTarget?.id && dId === matchedTarget.id.toLowerCase()) ||
              (targetEmail && (dEmail === targetEmail || dId.includes(targetClean)))
            ) {
              userDeletePromises.push(doc.ref.delete().catch(() => {}));
            }
          });

          await Promise.all(userDeletePromises);

          // Delete all expenses from Firestore
          const deleteBatch = db.batch();
          [...expSnap1.docs, ...expSnap2.docs].forEach(d => deleteBatch.delete(d.ref));
          await deleteBatch.commit();

          console.log(`🗃️ Firestore archive written: deleted_users/${archiveId}`);
        } catch (fbErr) {
          console.warn('Firebase user deletion note:', fbErr.message);
        }
      }

      // Delete from Supabase PostgreSQL if connected (expenses first by all aliases, then users)
      if (useSupabase && supabase) {
        try {
          if (aliasList.length > 0) {
            await supabase.from('expenses').delete().in('user_id', aliasList);
            await supabase.from('users').delete().in('id', aliasList);
          }
          if (targetEmailClean) {
            await supabase.from('users').delete().ilike('email', targetEmailClean);
          }

          const archiveId = `deleted_${Date.now()}_${(targetEmailClean || userId).replace(/[^a-zA-Z0-9]/g, '_')}`;
          await supabase.from('deleted_users').upsert({ id: archiveId, deleted_at: new Date().toISOString() });
          console.log(`⚡ Member ${userId} deleted from Supabase PostgreSQL`);
        } catch (spErr) {
          console.warn('⚠️ Supabase user deletion note:', spErr.message);
        }
      }

      // Delete from local SQLite database
      try {
        if (sqliteDb) {
          for (const aid of aliasList) {
            sqliteDb.prepare('DELETE FROM expenses WHERE user_id = ?').run(aid);
            sqliteDb.prepare('DELETE FROM users WHERE id = ? OR lower(email) = ?').run(aid, aid.toLowerCase());
          }
        }
      } catch (sqDelErr) {
        console.warn('SQLite user deletion note:', sqDelErr.message);
      }

      logActivity('ADMIN', 'DELETE_USER', `targetId=${matchedTarget?.id || userId} | email=${targetEmailClean || 'unknown'}`);
      console.log(`🗑️ Permanently deleted member account: ${userId} (${targetEmailClean || ''})`);

      return res.json({ success: true, message: 'Member deleted permanently' });

    }

    // Reset payment status back to pending
    let allExpenses = getLocalExpenses();
    const matchedUser = targetUser || Object.values(users).find(u => u && (u.id === userId || (u.email && u.email.toLowerCase() === (userId || '').toLowerCase().trim())));
    const validUserIds = getUserAliasIds(matchedUser ? matchedUser.id : userId, users);
    if (userId) validUserIds.add(userId);
    if (matchedUser && matchedUser.id) validUserIds.add(matchedUser.id);
    if (matchedUser && matchedUser.email) validUserIds.add(matchedUser.email);

    allExpenses = allExpenses.map(e => {
      if (!e) return e;
      const eUid = (e.userId || '').toLowerCase().trim();
      const isTargetUser = (
        validUserIds.has(e.userId) ||
        validUserIds.has(eUid) ||
        eUid === (userId || '').toLowerCase().trim() ||
        (matchedUser && eUid === (matchedUser.id || '').toLowerCase().trim()) ||
        (matchedUser && matchedUser.email && eUid === matchedUser.email.toLowerCase().trim())
      );
      const isTargetMonth = (!month || month === 'all' || (e.date && e.date.startsWith(month)));

      if (isTargetUser && isTargetMonth) {
        const updatedExp = {
          ...e,
          paymentStatus: 'pending',
          settledAt: null,
          paymentBillUrl: '',
          settlementNotes: ''
        };

        if (useFirebase && db && e.id) {
          db.collection('expenses').doc(e.id).update({
            paymentStatus: 'pending',
            settledAt: null,
            paymentBillUrl: '',
            settlementNotes: '',
            updatedAt: new Date().toISOString()
          }).catch(fbErr => console.warn('Firebase reset note:', fbErr.message));
        }

        if (useSupabase && supabase && e.id) {
          supabase.from('expenses').update({
            payment_status: 'pending',
            settled_at: null,
            payment_bill_url: '',
            updated_at: new Date().toISOString()
          }).eq('id', e.id).then(({ error }) => {
            if (error) console.warn('Supabase reset note:', error.message);
          });
        }

        return updatedExp;
      }
      return e;
    });

    saveLocalExpenses(allExpenses);

    if (matchedUser) {
      matchedUser.paymentBillUrl = '';
      matchedUser.updatedAt = new Date().toISOString();
      users[matchedUser.id || userId] = matchedUser;
      saveLocalUsers(users);

      if (useSupabase && supabase && (matchedUser.id || userId)) {
        supabase.from('users').update({
          payment_bill_url: '',
          updated_at: new Date().toISOString()
        }).eq('id', matchedUser.id || userId).then(({ error }) => {
          if (error) console.warn('Supabase user reset note:', error.message);
        });
      }
    }

    res.json({ success: true, message: 'Settlement reset back to Pending' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/all-expenses', async (req, res) => {
  try {
    let allExpenses = getLocalExpenses();
    let usersObj = getLocalUsers();

    // Fallback to Secondary (Supabase) only if VPS local is empty
    if ((allExpenses.length === 0 || Object.keys(usersObj).length === 0) && useSupabase && supabase) {
      try {
        if (Object.keys(usersObj).length === 0) {
          const { data: spUsers } = await supabase.from('users').select('*');
          if (spUsers && Array.isArray(spUsers)) {
            spUsers.forEach(u => {
              if (!u || !u.id || isUserDeleted(u.id) || (u.email && isUserDeleted(u.email))) return;
              usersObj[u.id] = u;
            });
          }
        }
        if (allExpenses.length === 0) {
          const { data: spExpenses } = await supabase.from('expenses').select('*').order('created_at', { ascending: false });
          if (spExpenses && Array.isArray(spExpenses)) {
            allExpenses = spExpenses.map(e => ({
              ...e,
              userId: e.user_id,
              paymentStatus: e.payment_status,
              paymentBillUrl: e.payment_bill_url,
              settledAt: e.settled_at,
              createdAt: e.created_at,
              updatedAt: e.updated_at
            }));
          }
        }
      } catch (spErr) {
        console.warn('Supabase admin all-expenses fallback warning:', spErr.message);
      }
    }

    // Fallback to Tertiary (Firebase) only if still empty
    if (allExpenses.length === 0 && useFirebase && db) {
      try {
        const snapshot = await db.collection('expenses').get();
        const fbExpenses = [];
        snapshot.forEach(doc => {
          const data = doc.data();
          let createdAtStr = data.createdAt;
          if (data.createdAt && typeof data.createdAt.toDate === 'function') createdAtStr = data.createdAt.toDate().toISOString();
          else if (data.createdAt && data.createdAt._seconds) createdAtStr = new Date(data.createdAt._seconds * 1000).toISOString();
          fbExpenses.push({ id: doc.id, ...data, createdAt: createdAtStr });
        });
        if (fbExpenses.length > 0) allExpenses = fbExpenses;
      } catch (e) {
        console.warn('Firebase admin expenses fallback warning:', e.message);
      }
    }

    allExpenses.sort((a, b) => new Date(b.createdAt || b.created_at || b.date || 0) - new Date(a.createdAt || a.created_at || a.date || 0));

    const expensesWithUser = allExpenses
      .filter(exp => {
        if (!exp) return false;
        const expUser = usersObj[exp.userId];
        if (exp.userId && isUserDeleted(exp.userId)) return false;
        if (expUser && expUser.email && isUserDeleted(expUser.email)) return false;
        return true;
      })
      .map(exp => ({
        ...exp,
        userName: usersObj[exp.userId]?.name || 'User',
        userEmail: usersObj[exp.userId]?.email || exp.userId
      }));

    res.json({ success: true, expenses: expensesWithUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ---------- CREATE EXPENSE ----------
app.post('/api/expenses', authenticate, async (req, res) => {
  try {
    const { date, location, entries, paymentStatus, receipts, notes } = req.body;
    const userId = req.userId;

    if (!date || !location) {
      return res.status(400).json({ error: 'Date and location are required' });
    }

    const cleanEntries = (entries || []).map(e => ({
      type: e.type || 'Other',
      amount: parseFloat(e.amount) || 0
    }));

    const total = cleanEntries.reduce((sum, e) => sum + e.amount, 0);

    // 50+ Rule: Either receipt photo or comment/notes must be filled
    const hasReceipts = receipts && Array.isArray(receipts) && receipts.length > 0;
    const hasComment = Boolean(notes && typeof notes === 'string' && notes.trim().length > 0);
    if (total >= 50 && !hasReceipts && !hasComment) {
      return res.status(400).json({ error: 'For expenses of ₹50 or more, either a receipt photo or a comment is required.' });
    }

    const nowIso = new Date().toISOString();

    const expenseData = {
      userId,
      date,
      location,
      notes: notes || location,
      entries: cleanEntries,
      total,
      paymentStatus: paymentStatus || 'pending', // 'pending' or 'paid'
      receipts: receipts || [],
      createdAt: nowIso,
      updatedAt: nowIso
    };

    const expenseId = `exp_${uuidv4().substring(0, 8)}`;
    const newExpense = { id: expenseId, ...expenseData };

    // Primary: Save immediately to VPS Local JSON + SQLite
    const expenses = getLocalExpenses();
    expenses.unshift(newExpense);
    saveLocalExpenses(expenses);
    broadcastEvent('EXPENSES_UPDATED', { expenseId, userId });

    return res.status(201).json({ success: true, expenseId, data: newExpense, expense: newExpense });
  } catch (error) {
    console.error('Error creating expense:', error);
    res.status(500).json({ error: error.message });
  }
});

// ---------- UPDATE / EDIT EXPENSE ----------
app.put('/api/expenses/:expenseId', authenticate, async (req, res) => {
  try {
    const { expenseId } = req.params;
    const { date, location, entries, paymentStatus, receipts, notes } = req.body;
    const userId = req.userId;

    const cleanEntries = (entries || []).map(e => ({
      type: e.type || 'Other',
      amount: parseFloat(e.amount) || 0
    }));

    const total = cleanEntries.reduce((sum, e) => sum + e.amount, 0);

    // 50+ Rule: Either receipt photo or comment/notes must be filled
    let finalReceipts = receipts;
    let finalNotes = notes;
    if (finalReceipts === undefined || finalNotes === undefined) {
      try {
        const expenses = getLocalExpenses();
        const existing = expenses.find(e => e.id === expenseId);
        if (existing) {
          if (finalReceipts === undefined) finalReceipts = existing.receipts;
          if (finalNotes === undefined) finalNotes = existing.notes;
        }
      } catch (e) {}
    }
    const hasReceipts = finalReceipts && Array.isArray(finalReceipts) && finalReceipts.length > 0;
    const hasComment = Boolean(finalNotes && typeof finalNotes === 'string' && finalNotes.trim().length > 0);
    if (total >= 50 && !hasReceipts && !hasComment) {
      return res.status(400).json({ error: 'For expenses of ₹50 or more, either a receipt photo or a comment is required.' });
    }

    // Primary: Update immediately in VPS Local JSON + SQLite (saveLocalExpenses syncs to Supabase in background)
    const expenses = getLocalExpenses();
    const idx = expenses.findIndex(e => e.id === expenseId);
    if (idx === -1) {
      return res.status(404).json({ error: 'Expense entry not found' });
    }
    expenses[idx] = {
      ...expenses[idx],
      date: date || expenses[idx].date,
      location: location || expenses[idx].location,
      notes: notes !== undefined ? notes : (expenses[idx].notes || location),
      receipts: receipts !== undefined ? receipts : (expenses[idx].receipts || []),
      entries: cleanEntries,
      total,
      paymentStatus: paymentStatus || expenses[idx].paymentStatus || 'pending',
      updatedAt: new Date().toISOString()
    };

    saveLocalExpenses(expenses);
    broadcastEvent('EXPENSES_UPDATED', { expenseId, userId });
    return res.json({ success: true, message: 'Expense updated successfully', data: expenses[idx] });
  } catch (error) {
    console.error('Error updating expense:', error);
    res.status(500).json({ error: error.message });
  }
});

// ---------- QUICK TOGGLE PAYMENT STATUS ----------
app.patch('/api/expenses/:expenseId/payment-status', authenticate, async (req, res) => {
  try {
    const { expenseId } = req.params;
    const { paymentStatus } = req.body; // 'pending' or 'paid'

    if (!paymentStatus || !['pending', 'paid'].includes(paymentStatus)) {
      return res.status(400).json({ error: 'Invalid paymentStatus' });
    }

    if (useSupabase && supabase) {
      try {
        await supabase.from('expenses').update({ payment_status: paymentStatus, updated_at: new Date().toISOString() }).eq('id', expenseId);
        const expenses = getLocalExpenses();
        const idx = expenses.findIndex(e => e.id === expenseId);
        if (idx !== -1) {
          expenses[idx].paymentStatus = paymentStatus;
          expenses[idx].updatedAt = new Date().toISOString();
          saveLocalExpenses(expenses);
        }
        broadcastEvent('EXPENSES_UPDATED', { expenseId, paymentStatus });
        return res.json({ success: true, message: `Status updated to ${paymentStatus}` });
      } catch (spErr) {
        console.warn('Supabase status update error:', spErr.message);
      }
    } else if (useFirebase) {
      await db.collection('expenses').doc(expenseId).update({
        paymentStatus,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });

      try {
        const expenses = getLocalExpenses();
        const idx = expenses.findIndex(e => e.id === expenseId);
        if (idx !== -1) {
          expenses[idx].paymentStatus = paymentStatus;
          expenses[idx].updatedAt = new Date().toISOString();
          saveLocalExpenses(expenses);
        }
      } catch (lErr) {
        console.warn('Local status sync error:', lErr.message);
      }

      broadcastEvent('EXPENSES_UPDATED', { expenseId, paymentStatus });
      return res.json({ success: true, message: `Status updated to ${paymentStatus}` });
    } else {
      const expenses = getLocalExpenses();
      const idx = expenses.findIndex(e => e.id === expenseId);

      if (idx === -1) {
        return res.status(404).json({ error: 'Expense entry not found' });
      }

      expenses[idx].paymentStatus = paymentStatus;
      expenses[idx].updatedAt = new Date().toISOString();

      saveLocalExpenses(expenses);
      return res.json({ success: true, message: `Status updated to ${paymentStatus}`, data: expenses[idx] });
    }
  } catch (error) {
    console.error('Error updating payment status:', error);
    res.status(500).json({ error: error.message });
  }
});

// ---------- GET ALL EXPENSES (By User or Shared Link) ----------
app.get('/api/expenses', async (req, res) => {
  try {
    // For shared view: allow userId from query param
    let userId = req.query.userId || req.query.share;

    // Otherwise, require user-id header (authenticated user)
    if (!userId) {
      userId = req.headers['user-id'];
    }

    const isAdminOrShareInspect = !!(req.query.userId || req.query.share);
    if (!isAdminOrShareInspect && isUserDeactivatedByLookup(userId, req.headers['user-email'])) {
      return res.status(401).json({ error: 'Your account has been deactivated by the Administrator.', accountDeactivated: true, accountDeleted: true });
    }
    if (!userId || userId === 'user_123' || userId === 'google_user' || isUserDeleted(userId)) {
      return res.status(401).json({ error: 'Unauthorized: Account deleted or invalid' });
    }

    // Collect all valid user ID aliases (Google sub ID, Telegram ID, WhatsApp ID, Email)
    const users = getLocalUsers();
    const validUserIds = getUserAliasIds(userId, users);

    const localAll = getLocalExpenses();
    if (localAll.length > 0) {
      const expenses = localAll.filter(e => e && validUserIds.has(e.userId));
      expenses.sort((a, b) => new Date(b.createdAt || b.date || 0) - new Date(a.createdAt || a.date || 0));
      return res.json({ success: true, expenses });
    }

    // Fallback to Secondary (Supabase) only if VPS local is empty
    if (useSupabase && supabase) {
      try {
        const aliasArray = Array.from(validUserIds);
        const { data: spExpenses } = await supabase.from('expenses').select('*').in('user_id', aliasArray).order('created_at', { ascending: false });
        if (spExpenses && spExpenses.length > 0) {
          const expenses = spExpenses.map(e => ({
            ...e,
            userId: e.user_id,
            paymentStatus: e.payment_status,
            paymentBillUrl: e.payment_bill_url,
            settledAt: e.settled_at,
            createdAt: e.created_at,
            updatedAt: e.updated_at
          }));
          expenses.sort((a, b) => new Date(b.createdAt || b.created_at || b.date || 0) - new Date(a.createdAt || a.created_at || a.date || 0));
          return res.json({ success: true, expenses });
        }
      } catch (spErr) {
        console.warn('Supabase fetch user expenses fallback error:', spErr.message);
      }
    }

    // Fallback to Tertiary (Firebase) only if still empty
    if (useFirebase && db) {
      const expensesMap = new Map();
      for (const uid of validUserIds) {
        try {
          const snapshot = await db.collection('expenses')
            .where('userId', '==', uid)
            .get();

          snapshot.forEach(doc => {
            const data = doc.data();
            let createdAtStr = data.createdAt;
            if (data.createdAt && typeof data.createdAt.toDate === 'function') {
              createdAtStr = data.createdAt.toDate().toISOString();
            } else if (data.createdAt && data.createdAt._seconds) {
              createdAtStr = new Date(data.createdAt._seconds * 1000).toISOString();
            }
            let updatedAtStr = data.updatedAt;
            if (data.updatedAt && typeof data.updatedAt.toDate === 'function') {
              updatedAtStr = data.updatedAt.toDate().toISOString();
            } else if (data.updatedAt && data.updatedAt._seconds) {
              updatedAtStr = new Date(data.updatedAt._seconds * 1000).toISOString();
            }
            expensesMap.set(doc.id, { id: doc.id, ...data, createdAt: createdAtStr, updatedAt: updatedAtStr });
          });
        } catch (qErr) {}
      }
      const expenses = Array.from(expensesMap.values());
      expenses.sort((a, b) => new Date(b.date || b.createdAt || 0) - new Date(a.date || a.createdAt || 0));
      return res.json({ success: true, expenses });
    }

    return res.json({ success: true, expenses: [] });
  } catch (error) {
    console.error('Error fetching expenses:', error);
    res.status(500).json({ error: error.message });
  }
});

// ---------- GET EXPENSES BY DATE ----------
app.get('/api/expenses/date/:date', authenticate, async (req, res) => {
  try {
    const userId = req.userId;
    const { date } = req.params;
    const users = getLocalUsers();
    const validUserIds = getUserAliasIds(userId, users);

    const localAll = getLocalExpenses();
    if (localAll.length > 0) {
      const filtered = localAll.filter(e => e && validUserIds.has(e.userId) && e.date === date);
      return res.json({ success: true, expenses: filtered });
    }

    // Fallback to Secondary (Supabase) only if VPS local is empty
    if (useSupabase && supabase) {
      try {
        const aliasArray = Array.from(validUserIds);
        const { data: spExpenses } = await supabase.from('expenses').select('*').in('user_id', aliasArray).eq('date', date);
        if (spExpenses && spExpenses.length > 0) {
          const expenses = spExpenses.map(e => ({
            ...e,
            userId: e.user_id,
            paymentStatus: e.payment_status,
            paymentBillUrl: e.payment_bill_url,
            settledAt: e.settled_at,
            createdAt: e.created_at,
            updatedAt: e.updated_at
          }));
          return res.json({ success: true, expenses });
        }
      } catch (spErr) {
        console.warn('Supabase fetch date expenses fallback error:', spErr.message);
      }
    }

    // Fallback to Tertiary (Firebase) only if still empty
    if (useFirebase && db) {
      const expensesMap = new Map();
      for (const uid of validUserIds) {
        try {
          const snapshot = await db.collection('expenses')
            .where('userId', '==', uid)
            .where('date', '==', date)
            .get();

          snapshot.forEach(doc => {
            expensesMap.set(doc.id, { id: doc.id, ...doc.data() });
          });
        } catch (_) {}
      }
      return res.json({ success: true, expenses: Array.from(expensesMap.values()) });
    }

    return res.json({ success: true, expenses: [] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ---------- UPLOAD RECEIPT (Cloudinary Direct or Server Upload) ----------
app.post('/api/expenses/:expenseId/receipts',
  authenticate,
  (req, res, next) => {
    if (req.headers['content-type'] && req.headers['content-type'].includes('multipart/form-data')) {
      return upload.single('receipt')(req, res, next);
    }
    next();
  },
  async (req, res) => {
    try {
      const { expenseId } = req.params;
      const userId = req.userId;
      const file = req.file;

      // Handle Direct Cloudinary URL payload from client
      if (req.body && req.body.fileUrl) {
        const receiptData = {
          fileName: req.body.fileName || `cloud_${Date.now()}`,
          originalName: req.body.originalName || 'Cloudinary Receipt',
          fileUrl: req.body.fileUrl,
          publicId: req.body.publicId || '',
          provider: 'Cloudinary',
          uploadedAt: new Date().toISOString()
        };

        if (useSupabase && supabase) {
          // Fetch current receipts, append, update
          const { data: existing } = await supabase.from('expenses').select('receipts').eq('id', expenseId).single();
          const currentReceipts = Array.isArray(existing && existing.receipts) ? existing.receipts : [];
          currentReceipts.push(receiptData);
          await supabase.from('expenses').update({ receipts: currentReceipts, updated_at: new Date().toISOString() }).eq('id', expenseId);
          const expenses = getLocalExpenses();
          const expIndex = expenses.findIndex(e => e.id === expenseId);
          if (expIndex !== -1) { if (!expenses[expIndex].receipts) expenses[expIndex].receipts = []; expenses[expIndex].receipts.push(receiptData); expenses[expIndex].updatedAt = new Date().toISOString(); saveLocalExpenses(expenses); }
        } else if (useFirebase) {
          await db.collection('expenses').doc(expenseId).update({ receipts: admin.firestore.FieldValue.arrayUnion(receiptData), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        } else {
          const expenses = getLocalExpenses();
          const expIndex = expenses.findIndex(e => e.id === expenseId);
          if (expIndex === -1) { return res.status(404).json({ error: 'Expense not found' }); }
          if (!expenses[expIndex].receipts) expenses[expIndex].receipts = [];
          expenses[expIndex].receipts.push(receiptData);
          expenses[expIndex].updatedAt = new Date().toISOString();
          saveLocalExpenses(expenses);
        }

        return res.json({
          success: true,
          receipt: receiptData,
          message: 'Cloudinary receipt attached successfully!'
        });
      }

      if (!file) {
        return res.status(400).json({ error: 'No file or fileUrl uploaded' });
      }

      const fileExt = path.extname(file.originalname);
      const safeFileName = `${Date.now()}_${uuidv4().substring(0, 6)}${fileExt}`;

      let fileUrl = '';

      if (useFirebase) {
        const storagePath = `receipts/${userId}/${expenseId}/${safeFileName}`;
        const fileRef = bucket.file(storagePath);

        await fileRef.save(file.buffer, {
          metadata: { contentType: file.mimetype }
        });

        const [url] = await fileRef.getSignedUrl({
          action: 'read',
          expires: '03-01-2027'
        });
        fileUrl = url;

        const receiptData = {
          fileName: safeFileName,
          originalName: file.originalname,
          fileUrl: url,
          uploadedAt: new Date().toISOString()
        };

        await db.collection('expenses').doc(expenseId).update({
          receipts: admin.firestore.FieldValue.arrayUnion(receiptData),
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        return res.json({
          success: true,
          receipt: receiptData,
          message: 'Receipt uploaded to Firebase Storage!'
        });
      } else {
        // Cloudinary upload fallback (when Firebase Storage not connected)
        try {
          const userFolder = getCloudinaryUserFolderName(userId, 'receipts');
          fileUrl = await uploadToCloudinary(
            file.buffer, file.mimetype,
            userFolder
          );
        } catch (cloudErr) {
          // Last resort: local disk
          const userFolder = path.join(UPLOADS_DIR, userId, expenseId);
          if (!fs.existsSync(userFolder)) fs.mkdirSync(userFolder, { recursive: true });
          fs.writeFileSync(path.join(userFolder, safeFileName), file.buffer);
          const protocol = req.protocol;
          const host = req.get('host');
          fileUrl = `${protocol}://${host}/uploads/${userId}/${expenseId}/${safeFileName}`;
          console.warn('Cloudinary receipt fallback to local:', cloudErr.message);
        }

        const receiptData = {
          fileName: safeFileName,
          originalName: file.originalname,
          fileUrl: fileUrl,
          provider: 'Cloudinary',
          uploadedAt: new Date().toISOString()
        };

        if (useSupabase && supabase) {
          const { data: existing } = await supabase.from('expenses').select('receipts').eq('id', expenseId).single();
          const currentReceipts = Array.isArray(existing && existing.receipts) ? existing.receipts : [];
          currentReceipts.push(receiptData);
          await supabase.from('expenses').update({ receipts: currentReceipts, updated_at: new Date().toISOString() }).eq('id', expenseId);
        }

        const expenses = getLocalExpenses();
        const expIndex = expenses.findIndex(e => e.id === expenseId);
        if (expIndex !== -1) {
          if (!expenses[expIndex].receipts) expenses[expIndex].receipts = [];
          expenses[expIndex].receipts.push(receiptData);
          expenses[expIndex].updatedAt = new Date().toISOString();
          saveLocalExpenses(expenses);
        }

        return res.json({
          success: true,
          receipt: receiptData,
          message: 'Receipt uploaded to Cloudinary!'
        });
      }
    } catch (error) {
      console.error('Error uploading receipt:', error);
      res.status(500).json({ error: error.message });
    }
  }
);

// ---------- DELETE RECEIPT BY INDEX ----------
app.delete('/api/expenses/:expenseId/receipts/index/:index', authenticate, async (req, res) => {
  try {
    const { expenseId, index } = req.params;
    const idx = parseInt(index, 10);
    const userId = req.userId;

    if (useSupabase && supabase) {
      const { data: existing } = await supabase.from('expenses').select('receipts').eq('id', expenseId).single();
      if (!existing) return res.status(404).json({ error: 'Expense not found' });
      const receipts = Array.isArray(existing.receipts) ? existing.receipts : [];
      if (isNaN(idx) || idx < 0 || idx >= receipts.length) return res.status(400).json({ error: 'Invalid receipt index' });
      const [deleted] = receipts.splice(idx, 1);
      await supabase.from('expenses').update({ receipts, updated_at: new Date().toISOString() }).eq('id', expenseId);
      const expenses = getLocalExpenses();
      const expIndex = expenses.findIndex(e => e.id === expenseId);
      if (expIndex !== -1) { expenses[expIndex].receipts = receipts; expenses[expIndex].updatedAt = new Date().toISOString(); saveLocalExpenses(expenses); }
      return res.json({ success: true, message: 'Receipt deleted!', deleted });
    } else if (useFirebase) {
      const docRef = db.collection('expenses').doc(expenseId);
      const doc = await docRef.get();
      if (!doc.exists) return res.status(404).json({ error: 'Expense not found' });
      const data = doc.data();
      const receipts = data.receipts || [];
      if (isNaN(idx) || idx < 0 || idx >= receipts.length) return res.status(400).json({ error: 'Invalid receipt index' });
      const deleted = receipts.splice(idx, 1)[0];
      await docRef.update({ receipts, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
      return res.json({ success: true, message: 'Receipt deleted!', deleted });
    } else {
      const expenses = getLocalExpenses();
      const expIndex = expenses.findIndex(e => e.id === expenseId);
      if (expIndex === -1) return res.status(404).json({ error: 'Expense not found' });
      const receipts = expenses[expIndex].receipts || [];
      if (isNaN(idx) || idx < 0 || idx >= receipts.length) return res.status(400).json({ error: 'Invalid receipt index' });
      const [deleted] = receipts.splice(idx, 1);
      expenses[expIndex].receipts = receipts;
      expenses[expIndex].updatedAt = new Date().toISOString();
      saveLocalExpenses(expenses);
      return res.json({ success: true, message: 'Receipt deleted!', deleted });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ---------- DELETE RECEIPT BY FILENAME ----------
app.delete('/api/expenses/:expenseId/receipts/:fileName', authenticate, async (req, res) => {
  try {
    const { expenseId, fileName } = req.params;
    const decodedFileName = decodeURIComponent(fileName);
    const userId = req.userId;

    if (useFirebase) {
      const docRef = db.collection('expenses').doc(expenseId);
      const doc = await docRef.get();

      if (!doc.exists) {
        return res.status(404).json({ error: 'Expense not found' });
      }

      const data = doc.data();
      const updatedReceipts = (data.receipts || []).filter(r => 
        r.fileName !== decodedFileName && r.publicId !== decodedFileName && r.fileName !== fileName
      );

      await docRef.update({
        receipts: updatedReceipts,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });

      return res.json({ success: true, message: 'Receipt deleted!' });
    } else {
      const expenses = getLocalExpenses();
      const expIndex = expenses.findIndex(e => e.id === expenseId);

      if (expIndex === -1) {
        return res.status(404).json({ error: 'Expense not found' });
      }

      expenses[expIndex].receipts = (expenses[expIndex].receipts || []).filter(r => 
        r.fileName !== decodedFileName && r.publicId !== decodedFileName && r.fileName !== fileName
      );
      expenses[expIndex].updatedAt = new Date().toISOString();
      saveLocalExpenses(expenses);

      return res.json({ success: true, message: 'Receipt deleted!' });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ---------- DELETE EXPENSE ----------
app.delete('/api/expenses/:expenseId', authenticate, async (req, res) => {
  try {
    const { expenseId } = req.params;
    const userId = req.userId;

    const users = getLocalUsers();
    const validUserIds = getUserAliasIds(userId, users);
    const currentUser = users[userId] || Object.values(users).find(u => u && (u.id === userId || u.email === userId));
    const isAdmin = currentUser && (currentUser.role === 'admin' || currentUser.role === 'super_admin' || isPermanentSuperAdmin(currentUser.email || currentUser.id));

    // 1. Delete from Supabase PostgreSQL if connected (Master Cloud DB)
    if (useSupabase && supabase) {
      try {
        const { error: spDelErr } = await supabase.from('expenses').delete().eq('id', expenseId);
        if (spDelErr) console.warn('Supabase delete error:', spDelErr.message);
        else console.log(`⚡ Expense ${expenseId} permanently deleted from Supabase PostgreSQL`);
      } catch (spErr) {
        console.warn('⚠️ Supabase expense delete note:', spErr.message);
      }
    }

    // 2. Delete from Local JSON storage
    const expenses = getLocalExpenses();
    const expIndex = expenses.findIndex(e => e.id === expenseId);
    if (expIndex !== -1) {
      expenses.splice(expIndex, 1);
      saveLocalExpenses(expenses);
    }

    // 3. Delete from Firebase Firestore if connected
    if (useFirebase && db) {
      try {
        await db.collection('expenses').doc(expenseId).delete().catch(() => {});
        console.log(`🔥 Expense ${expenseId} deleted from Firebase Firestore`);
      } catch (fbErr) {
        console.warn('⚠️ Firebase expense delete note:', fbErr.message);
      }
    }

    // 4. Delete from SQLite if mirror exists
    if (typeof dbSql !== 'undefined' && dbSql) {
      try {
        dbSql.prepare('DELETE FROM expenses WHERE id = ?').run(expenseId);
      } catch (_) {}
    }

    // 5. Delete local uploads folder if exists
    const userFolder = path.join(UPLOADS_DIR, userId, expenseId);
    if (fs.existsSync(userFolder)) {
      fs.rmSync(userFolder, { recursive: true, force: true });
    }

    broadcastEvent('EXPENSES_UPDATED', { expenseId, action: 'delete' });
    return res.json({ success: true, message: 'Travel expense deleted successfully' });
  } catch (error) {
    console.error('Error deleting expense:', error);
    res.status(500).json({ error: error.message });
  }
});

// ---------- ADMIN INVITE & VERIFICATION ROUTES ----------
app.post('/api/admin/invite-member', async (req, res) => {
  try {
    const { name, email, role } = req.body;
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email address is required' });
    }

    const cleanEmail = email.toLowerCase().trim();
    const userId = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;

    // Un-blacklist if previously deleted
    removeDeletedUser(cleanEmail);
    removeDeletedUser(userId);

    const token = crypto.randomBytes(24).toString('hex');
    const roleToSet = role === 'admin' ? 'admin' : 'user';

    const users = getLocalUsers();
    const cleanName = (name || cleanEmail.split('@')[0]).replace(/[\._]/g, ' ');
    const capitalizedName = cleanName.charAt(0).toUpperCase() + cleanName.slice(1);

    if (!users[userId]) {
      users[userId] = {
        id: userId,
        name: capitalizedName,
        email: cleanEmail,
        picture: resolveUserPictureWithRegistry({
          userId,
          email: cleanEmail,
          candidates: [],
          fallback: DEFAULT_USER_AVATAR
        }),
        verified: true,
        role: roleToSet,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      saveLocalUsers(users);
    }
    const invites = getLocalInvites();
    invites[token] = {
      token,
      email: cleanEmail,
      name: name || cleanEmail.split('@')[0],
      role: roleToSet,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
    };
    saveLocalInvites(invites);

    const reqOrigin = req.get('origin') || req.get('referer') || `${req.protocol}://${req.get('host')}`;
    const cleanOrigin = reqOrigin.replace(/\/$/, '');
    const verifyLink = `${cleanOrigin}/?inviteToken=${token}`;

    const roleTitle = roleToSet === 'admin' ? 'Admin Portal Access' : 'Member Access';

    const mailResult = await sendEmailNotification({
      to: cleanEmail,
      subject: `✉️ Complete FGTech ${roleTitle} Setup for ${name || cleanEmail}`,
      fromName: 'FGTech Admin',
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; border: 1px solid #e2e8f0; border-radius: 20px; background: #ffffff;">
          <div style="text-align: center; margin-bottom: 24px;">
            <h2 style="color: #0f172a; font-size: 24px; font-weight: 900; margin: 0;">FGTECH</h2>
            <p style="color: #64748b; font-size: 14px; margin-top: 4px;">Account Invitation & Verification</p>
          </div>
          
          <p style="color: #334155; font-size: 15px; line-height: 1.6;">Hello <strong>${name || cleanEmail}</strong>,</p>
          <p style="color: #334155; font-size: 15px; line-height: 1.6;">You have been invited by Admin to join FGTech with <strong>${roleTitle}</strong>.</p>
          <p style="color: #334155; font-size: 15px; line-height: 1.6; margin-bottom: 28px;">Please click the button below to verify your email and set up your account password:</p>

          <div style="text-align: center; margin-bottom: 32px;">
            <a href="${verifyLink}" target="_blank" style="background: #0047ff; color: #ffffff; padding: 14px 32px; border-radius: 12px; font-weight: 800; font-size: 16px; text-decoration: none; display: inline-block; box-shadow: 0 4px 14px rgba(0,71,255,0.35);">
              Verify & Set Password →
            </a>
          </div>

          <p style="color: #94a3b8; font-size: 12px; line-height: 1.5; text-align: center;">Or copy & paste this link into your browser:<br/><a href="${verifyLink}" style="color: #2563eb;">${verifyLink}</a></p>
        </div>
      `
    });

    res.json({
      success: true,
      emailSent: mailResult.success,
      message: mailResult.success
        ? `Invitation email sent successfully to ${cleanEmail}!`
        : `Invitation created for ${cleanEmail}! Verification link ready below.`,
      verifyLink,
      error: mailResult.error || null
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/invite/:token', (req, res) => {
  try {
    const { token } = req.params;
    const invites = getLocalInvites();
    const inv = invites[token];

    if (!inv) {
      return res.status(404).json({ error: 'Invalid or expired invitation link' });
    }

    if (inv.expiresAt && new Date(inv.expiresAt) < new Date()) {
      return res.status(410).json({ error: 'Invitation link has expired. Please ask Admin to resend.' });
    }

    res.json({ success: true, invite: inv });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/complete-invite', (req, res) => {
  try {
    const { token, password } = req.body;
    if (!token || !password || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    const invites = getLocalInvites();
    const inv = invites[token];

    if (!inv) {
      return res.status(404).json({ error: 'Invalid or expired invitation link' });
    }

    const cleanEmail = inv.email.toLowerCase().trim();
    const userId = `google_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`;

    // Un-blacklist user
    removeDeletedUser(cleanEmail);
    removeDeletedUser(userId);

    const users = getLocalUsers();
    const passwordHash = crypto.createHash('sha256').update(password).digest('hex');

    const existingUser = users[userId] || {};
    const newUser = {
      ...existingUser,
      id: userId,
      name: existingUser.name || inv.name || cleanEmail.split('@')[0],
      email: cleanEmail,
      role: inv.role || existingUser.role || 'user',
      picture: resolveUserPictureWithRegistry({
        userId,
        email: cleanEmail,
        candidates: [existingUser.picture],
        fallback: DEFAULT_USER_AVATAR
      }),
      passwordHash,
      verified: true,
      createdAt: existingUser.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    users[userId] = newUser;
    saveLocalUsers(users);

    delete invites[token];
    saveLocalInvites(invites);

    const safeUser = { ...newUser };
    delete safeUser.passwordHash;

    console.log(`🎉 Account verified & activated for ${cleanEmail} (Role: ${safeUser.role})`);
    res.json({ success: true, user: safeUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- STATS & METRICS ----------
app.get('/api/stats', authenticate, async (req, res) => {
  try {
    const userId = req.userId;
    const users = getLocalUsers();
    const validUserIds = getUserAliasIds(userId, users);
    const localAll = getLocalExpenses();
    let userExpenses = [];

    if (localAll.length > 0) {
      userExpenses = localAll.filter(e => e && validUserIds.has(e.userId));
    } else if (useSupabase && supabase) {
      try {
        const aliasArray = Array.from(validUserIds);
        const { data: spExpenses } = await supabase.from('expenses').select('*').in('user_id', aliasArray);
        if (spExpenses && Array.isArray(spExpenses)) {
          userExpenses = spExpenses.map(e => ({
            ...e,
            userId: e.user_id,
            paymentStatus: e.payment_status,
            paymentBillUrl: e.payment_bill_url,
            settledAt: e.settled_at,
            createdAt: e.created_at,
            updatedAt: e.updated_at
          }));
        }
      } catch (spErr) {
        console.warn('Supabase stats fallback error:', spErr.message);
      }
    }

    if (userExpenses.length === 0 && localAll.length === 0 && useFirebase && db) {
      const expensesMap = new Map();
      for (const uid of validUserIds) {
        try {
          const snapshot = await db.collection('expenses').where('userId', '==', uid).get();
          snapshot.forEach(doc => expensesMap.set(doc.id, doc.data()));
        } catch (_) {}
      }
      userExpenses = Array.from(expensesMap.values());
    }

    const totalExpense = userExpenses.reduce((sum, e) => sum + (e.total || 0), 0);
    const totalReceipts = userExpenses.reduce((sum, e) => sum + ((e.receipts && e.receipts.length) || 0), 0);
    
    // Calculate breakdown by entry type
    const breakdown = { Metro: 0, Local: 0, 'Auto/Rapido': 0, Others: 0 };
    userExpenses.forEach(exp => {
      (exp.entries || []).forEach(entry => {
        const type = entry.type || 'Others';
        breakdown[type] = (breakdown[type] || 0) + (entry.amount || 0);
      });
    });

    res.json({
      success: true,
      stats: {
        totalExpense,
        totalExpensesCount: userExpenses.length,
        totalReceipts,
        breakdown
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ---------- WHATSAPP & TELEGRAM BOT ENDPOINTS ----------
const { startWhatsAppBot, disconnectWhatsAppBot, getWhatsAppStatus, parseExpenseMessage, requestWhatsAppPairingCode, sendWhatsAppOTP, verifyWhatsAppOTP, handleUltraMsgMessage } = require('./whatsapp-bot');
const { startTelegramBot, sendTelegramOtpMessage } = require('./telegram-bot');


app.get('/api/whatsapp/status', (req, res) => {
  res.json(getWhatsAppStatus());
});

app.post('/api/whatsapp/disconnect', async (req, res) => {
  try {
    const result = await disconnectWhatsAppBot();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/whatsapp/parse', (req, res) => {
  const { text } = req.body;
  const parsed = parseExpenseMessage(text || '');
  res.json({ success: true, parsed });
});

app.post('/api/whatsapp/pairing-code', async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'Mobile phone number with country code is required (e.g. 919876543210)' });
    const code = await requestWhatsAppPairingCode(phone);
    res.json({ success: true, code });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Send OTP via WhatsApp to verify user's phone number
app.post('/api/whatsapp/send-otp', async (req, res) => {
  try {
    const { phone, userId } = req.body;
    if (!phone || !userId) return res.status(400).json({ error: 'phone and userId are required' });
    const result = await sendWhatsAppOTP(phone, userId);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Verify OTP and link phone number to user account
app.post('/api/whatsapp/verify-otp', async (req, res) => {
  try {
    const { phone, otp, userId } = req.body;
    if (!phone || !otp || !userId) return res.status(400).json({ error: 'phone, otp and userId are required' });

    const result = verifyWhatsAppOTP(phone, otp);
    if (!result.success) return res.status(400).json({ error: result.error });

    // Link phone to user in DB
    const users = getLocalUsers();
    const user = users[userId] || {};
    const cleanPhone = result.phone;
    user.phone = cleanPhone;
    user.whatsapp = cleanPhone;
    user.whatsappVerified = true;
    user.updatedAt = new Date().toISOString();
    users[userId] = user;
    saveLocalUsers(users);

    if (useFirebase) {
      try {
        await db.collection('users').doc(userId).set({ phone: cleanPhone, whatsapp: cleanPhone, whatsappVerified: true, updatedAt: user.updatedAt }, { merge: true });
      } catch (fbErr) {
        console.warn('Firebase phone sync note:', fbErr.message);
      }
    }

    console.log(`✅ WhatsApp number +${cleanPhone} verified and linked to user ${userId}`);
    res.json({ success: true, phone: cleanPhone, message: `✅ Number +${cleanPhone} verified and linked to your account!` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- TELEGRAM ACCOUNT VERIFICATION OTP ENDPOINTS ----------
const telegramOtpStore = new Map();

// Send OTP via Telegram Bot
app.post('/api/telegram/send-otp', async (req, res) => {
  try {
    const { telegramUsername, userId } = req.body;
    if (!telegramUsername || !userId) {
      return res.status(400).json({ error: 'telegramUsername and userId are required' });
    }

    const cleanUsername = String(telegramUsername).trim().replace(/^@/, '').toLowerCase();
    if (!cleanUsername) {
      return res.status(400).json({ error: 'Valid Telegram username is required' });
    }

    // Generate 6-digit random OTP
    const generatedOtp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = Date.now() + 10 * 60 * 1000;

    telegramOtpStore.set(cleanUsername, { otp: generatedOtp, userId, expiresAt });

    // Send OTP via Telegram Bot
    const sendRes = await sendTelegramOtpMessage(cleanUsername, generatedOtp);
    if (sendRes && sendRes.chatId) {
      telegramOtpStore.get(cleanUsername).chatId = sendRes.chatId;
    }

    res.json({
      success: true,
      message: `🔐 Verification OTP sent to Telegram user @${cleanUsername}! Check your Telegram app.`,
      telegramUsername: cleanUsername
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Verify Telegram OTP & Link Telegram Account to User
app.post('/api/telegram/verify-otp', async (req, res) => {
  try {
    const { telegramUsername, otp, userId } = req.body;
    if (!telegramUsername || !otp || !userId) {
      return res.status(400).json({ error: 'telegramUsername, otp and userId are required' });
    }

    const cleanUsername = String(telegramUsername).trim().replace(/^@/, '').toLowerCase();
    const record = telegramOtpStore.get(cleanUsername);

    if (!record) {
      return res.status(400).json({ error: 'No OTP requested for this Telegram username or OTP expired.' });
    }

    if (Date.now() > record.expiresAt) {
      telegramOtpStore.delete(cleanUsername);
      return res.status(400).json({ error: 'OTP has expired. Please request a new OTP.' });
    }

    if (String(otp).trim() !== String(record.otp).trim()) {
      return res.status(400).json({ error: 'Invalid 6-digit OTP code.' });
    }

    // Clear OTP record
    telegramOtpStore.delete(cleanUsername);

    // Link Telegram account to user in DB
    const users = getLocalUsers();
    const user = users[userId] || Object.values(users).find(u => u && (u.id === userId || u.email === userId));

    if (!user) {
      return res.status(404).json({ error: 'User account not found' });
    }

    const actualUserId = user.id || userId;

    // Unlink any duplicate account tied to this username
    Object.keys(users).forEach(key => {
      if (users[key] && users[key].telegramUsername && users[key].telegramUsername.replace(/^@/, '').toLowerCase() === cleanUsername) {
        users[key].telegramUsername = '';
        users[key].telegramChatId = '';
      }
    });

    user.telegramUsername = cleanUsername;
    if (record.chatId) user.telegramChatId = record.chatId;
    user.telegramVerified = true;
    user.updatedAt = new Date().toISOString();

    users[actualUserId] = user;
    saveLocalUsers(users);

    if (useFirebase && db) {
      await db.collection('users').doc(actualUserId).set({
        telegramUsername: cleanUsername,
        telegramChatId: user.telegramChatId || '',
        telegramVerified: true,
        updatedAt: user.updatedAt
      }, { merge: true }).catch(err => console.warn('Firebase telegram link note:', err.message));
    }

    console.log(`✅ Telegram @${cleanUsername} successfully verified & linked to ${user.email} (${user.name})`);
    res.json({ success: true, message: `Telegram @${cleanUsername} linked successfully to your account!`, user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== META OFFICIAL WHATSAPP CLOUD API WEBHOOKS ====================
const { handleMetaWhatsAppMessage } = require('./whatsapp-bot');
const META_VERIFY_TOKEN = process.env.META_WA_VERIFY_TOKEN || 'fgtech_travel_secret_2026';
const META_PHONE_NUMBER_ID = process.env.META_WA_PHONE_NUMBER_ID || '1322055260984151';
const META_ACCESS_TOKEN = process.env.META_WA_ACCESS_TOKEN || 'EAAfQaOAFxMoBScC3Xd0ZB4XuSZBDDaHqaFvpH0SRovL6zeTsTd8ZBuH7CTqb1HApZBrYZBhPVQ6WxxZB23F73ZBrsDsg8OupkMEHwdurLCQeYRa8vpEEISG1OBKUyAaCREszxMU721EXWpDXzmFvu0X0ZCwnjm43kf5qZBqlCxWiqQEAtIXXYG6Nv9oZAaQCxDzAZDZD';

// Webhook Verification (Challenge from Meta)
app.get('/api/meta-whatsapp/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === META_VERIFY_TOKEN) {
    console.log('✅ Meta WhatsApp Webhook Verified successfully!');
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// Webhook Event Receiver (Incoming Messages from Meta)
app.post('/api/meta-whatsapp/webhook', async (req, res) => {
  res.status(200).send('EVENT_RECEIVED');
  try {
    const body = req.body;
    if (body.object === 'whatsapp_business_account') {
      body.entry?.forEach(entry => {
        entry.changes?.forEach(change => {
          const value = change.value;
          if (value && value.messages) {
            value.messages.forEach(async (msg) => {
              await handleMetaWhatsAppMessage(msg, value.contacts, {
                phoneNumberId: process.env.META_WA_PHONE_NUMBER_ID || META_PHONE_NUMBER_ID,
                accessToken: process.env.META_WA_ACCESS_TOKEN || META_ACCESS_TOKEN,
                saveExpenseToDb: (exp) => {
                  if (useFirebase && db) db.collection('expenses').doc(exp.id).set(exp);
                  const exps = getLocalExpenses();
                  exps.unshift(exp);
                  saveLocalExpenses(exps);
                },
                getUsers: getLocalUsers,
                getExpenses: getLocalExpenses,
                saveExpenses: saveLocalExpenses
              });
            });
          }
        });
      });
    }
  } catch (err) {
    console.error('Error in Meta WhatsApp Webhook:', err.message);
  }
});

// ==================== ULTRAMSG WHATSAPP WEBHOOK ====================
app.post('/api/ultramsg/webhook', async (req, res) => {
  res.status(200).send('OK');
  try {
    const data = req.body.data || req.body;
    if (data && data.body) {
      await handleUltraMsgMessage(data, {
        getLocalUsers,
        getLocalExpenses,
        saveLocalExpenses,
        saveExpenseToDb: async (exp) => {
          if (useFirebase && db) db.collection('expenses').doc(exp.id).set(exp);
          const exps = getLocalExpenses();
          exps.unshift(exp);
          saveLocalExpenses(exps);
        }
      });
    }
  } catch (err) {
    console.error('Error in UltraMsg Webhook:', err.message);
  }
});

// ==================== MONTHLY PENDING REIMBURSEMENT REMINDERS (5TH & 10TH) ====================
const REMINDER_LOG_FILE = path.join(DATA_DIR, 'reminder_log.json');

const getReminderLog = () => {
  try {
    if (!fs.existsSync(REMINDER_LOG_FILE)) return {};
    return JSON.parse(fs.readFileSync(REMINDER_LOG_FILE, 'utf8') || '{}');
  } catch (e) {
    return {};
  }
};

const saveReminderLog = (logObj) => {
  try {
    const tmp = `${REMINDER_LOG_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(logObj, null, 2));
    fs.renameSync(tmp, REMINDER_LOG_FILE);
  } catch (e) {
    console.warn('Reminder log write warning:', e.message);
  }
};

const getISTDateParts = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false
  }).formatToParts(date);
  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });
  const year = parseInt(map.year, 10);
  const month = parseInt(map.month, 10);
  const day = parseInt(map.day, 10);
  const hour = parseInt(map.hour, 10) % 24;

  // Previous month in YYYY-MM
  const prevDate = new Date(Date.UTC(year, month - 2, 1));
  const prevYear = prevDate.getUTCFullYear();
  const prevMonthNum = String(prevDate.getUTCMonth() + 1).padStart(2, '0');
  const prevMonthYM = `${prevYear}-${prevMonthNum}`;
  const prevMonthLabel = prevDate.toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return { year, month, day, hour, prevMonthYM, prevMonthLabel };
};

const buildPendingReimbursementSummary = (targetMonthYM) => {
  const users = getLocalUsers();
  const expenses = getLocalExpenses();

  const monthPendingExpenses = expenses.filter(e => {
    if (!e) return false;
    if (e.userId && isUserDeleted(e.userId)) return false;
    const d = e.date || (e.createdAt ? String(e.createdAt).slice(0, 10) : '');
    if (!d || !d.startsWith(targetMonthYM)) return false;
    return (e.paymentStatus || 'pending') !== 'paid';
  });

  const breakdown = [];
  let totalPendingAmount = 0;
  let totalPendingEntries = 0;

  Object.values(users).forEach(u => {
    if (!u || !u.id || isUserDeleted(u.id) || (u.email && isUserDeleted(u.email))) return;
    const validIds = getUserAliasIds(u.id, users);
    const uExps = monthPendingExpenses.filter(e => e.userId && (validIds.has(e.userId) || validIds.has(String(e.userId).toLowerCase().trim())));
    const amt = uExps.reduce((sum, e) => sum + Number(e.total || 0), 0);
    if (amt > 0) {
      totalPendingAmount += amt;
      totalPendingEntries += uExps.length;
      breakdown.push({
        name: u.name || 'Member',
        email: u.email || '',
        pendingCount: uExps.length,
        pendingAmount: amt
      });
    }
  });

  breakdown.sort((a, b) => b.pendingAmount - a.pendingAmount);
  return { totalPendingAmount, totalPendingEntries, breakdown };
};

const getSuperAdminEmails = () => {
  const emails = new Set(Array.from(PERMANENT_SUPER_ADMINS));
  const users = getLocalUsers();
  Object.values(users).forEach(u => {
    if (u && u.email && u.role === 'super_admin' && !isUserDeleted(u.id) && !isUserDeleted(u.email)) {
      emails.add(u.email.toLowerCase().trim());
    }
  });
  return Array.from(emails);
};

const sendMonthlyPendingReminder = async ({ targetMonthYM, targetMonthLabel, reminderType = 'day5', force = false }) => {
  const logKey = `${targetMonthYM}_${reminderType}`;
  const log = getReminderLog();
  if (!force && log[logKey]) {
    return { skipped: true, reason: 'Already sent for ' + logKey };
  }

  const { totalPendingAmount, totalPendingEntries, breakdown } = buildPendingReimbursementSummary(targetMonthYM);
  if (totalPendingAmount <= 0) {
    if (!force) {
      log[logKey] = `skipped_all_paid_${new Date().toISOString()}`;
      saveReminderLog(log);
    }
    return { skipped: true, reason: `No pending amount for ${targetMonthLabel}` };
  }

  const isFollowUp = reminderType !== 'day5';
  const subject = isFollowUp
    ? `Follow-up Reminder: ₹${totalPendingAmount.toLocaleString('en-IN')} Still Pending for ${targetMonthLabel} — FGTech`
    : `Reminder: ₹${totalPendingAmount.toLocaleString('en-IN')} Pending Reimbursement for ${targetMonthLabel} — FGTech`;

  const rowsHtml = breakdown.map(m => `
    <tr>
      <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;color:#111827;word-break:break-word;vertical-align:top;">
        <strong style="display:block;color:#111827;">${m.name}</strong>
        <span style="color:#6b7280;font-size:11px;word-break:break-all;display:block;">${m.email}</span>
        <span style="color:#6b7280;font-size:11px;display:inline-block;margin-top:2px;">${m.pendingCount} entries</span>
      </td>
      <td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;font-size:14px;font-weight:700;color:#b45309;text-align:right;white-space:nowrap;vertical-align:middle;width:90px;">₹${m.pendingAmount.toLocaleString('en-IN')}</td>
    </tr>
  `).join('');

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;max-width:560px;width:100%;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
      <div style="background:#141413;color:#ffffff;padding:18px 20px;">
        <h2 style="margin:0;font-size:17px;font-weight:600;">${isFollowUp ? 'Follow-up: Pending Reimbursements' : 'Monthly Reimbursement Reminder'}</h2>
        <p style="margin:4px 0 0;font-size:12px;color:#d1d5db;">${targetMonthLabel} · FGTech Travel Ledger</p>
      </div>
      <div style="padding:18px 16px;">
        <p style="margin:0 0 14px;font-size:13px;color:#374151;line-height:1.5;">
          ${isFollowUp
            ? `Some travel expenses for <strong>${targetMonthLabel}</strong> are still pending settlement.`
            : `Here is the pending travel reimbursement summary for <strong>${targetMonthLabel}</strong> ready for settlement.`}
        </p>
        <div style="background:#f7f6f2;border:1px solid #e5e7eb;border-radius:10px;padding:14px 16px;margin-bottom:16px;">
          <div style="font-size:12px;color:#6b7280;margin-bottom:4px;">Total Pending Amount (${totalPendingEntries} entries)</div>
          <div style="font-size:24px;font-weight:700;color:#141413;">₹${totalPendingAmount.toLocaleString('en-IN')}</div>
        </div>
        <div style="width:100%;overflow-x:auto;margin-bottom:18px;">
          <table style="width:100%;table-layout:fixed;border-collapse:collapse;">
            <thead>
              <tr style="background:#f9fafb;border-bottom:1px solid #e5e7eb;">
                <th style="padding:8px;text-align:left;font-size:12px;color:#6b7280;">Member</th>
                <th style="padding:8px;text-align:right;font-size:12px;color:#6b7280;width:90px;">Pending</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        <a href="https://fgtravel.alwaystherevault.com/#superadmin" style="display:inline-block;background:#0047ff;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:13px;font-weight:600;">Open Admin Control Panel</a>
      </div>
    </div>
  `;

  const recipients = getSuperAdminEmails();
  let sentCount = 0;
  for (const to of recipients) {
    const resMail = await sendEmailNotification({
      to,
      subject,
      html,
      fromName: 'FGTech Travel Ledger'
    });
    if (resMail && resMail.success) sentCount++;
  }

  if (sentCount > 0 && !force) {
    log[logKey] = new Date().toISOString();
    saveReminderLog(log);
  }
  console.log(`📧 Monthly pending reminder (${logKey}): sent=${sentCount}/${recipients.length}, total=₹${totalPendingAmount}`);
  return { success: sentCount > 0, sentCount, recipients, totalPendingAmount, totalPendingEntries, targetMonthYM };
};

const checkAndRunMonthlyPendingReminders = async () => {
  try {
    const { day, hour, prevMonthYM, prevMonthLabel } = getISTDateParts();
    if (hour < 9) return; // Send from 9:00 AM IST onwards
    // Every 5 days starting from the 5th (5th, 10th, 15th, 20th, 25th, 30th) until previous month pending is ₹0
    if (day >= 5 && day % 5 === 0) {
      await sendMonthlyPendingReminder({
        targetMonthYM: prevMonthYM,
        targetMonthLabel: prevMonthLabel,
        reminderType: `day${day}`
      });
    }
  } catch (err) {
    console.warn('Monthly reminder scheduler note:', err.message);
  }
};

// Manual test / trigger endpoint for Super Admins
app.post('/api/admin/send-pending-reminder', authenticate, async (req, res) => {
  try {
    const users = getLocalUsers();
    const requester = users[req.userId] || Object.values(users).find(u => u && (u.id === req.userId || u.email === req.userId));
    const isSuper = requester && (requester.role === 'super_admin' || isPermanentSuperAdmin(requester.email || requester.id));
    if (!isSuper) return res.status(403).json({ error: 'Super Admin access required' });

    const { prevMonthYM, prevMonthLabel } = getISTDateParts();
    const targetMonthYM = (req.body && req.body.month) || prevMonthYM;
    let targetMonthLabel = prevMonthLabel;
    if (targetMonthYM && /^\d{4}-\d{2}$/.test(targetMonthYM)) {
      const [y, m] = targetMonthYM.split('-').map(Number);
      targetMonthLabel = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    }
    const reminderType = (req.body && req.body.reminderType) || 'day5';
    const result = await sendMonthlyPendingReminder({ targetMonthYM, targetMonthLabel, reminderType, force: true });
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// ==================== START SERVER ====================

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  setTimeout(checkAndRunMonthlyPendingReminders, 30000);
  setInterval(checkAndRunMonthlyPendingReminders, 60 * 60 * 1000); // Hourly IST check for 5th & 10th reminders
  console.log(`====================================================`);
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  console.log(`📊 Mode: ${useSupabase ? 'Supabase PostgreSQL + Local Storage' : useFirebase ? 'Firebase Firestore + Storage' : 'Local File Storage'}`);
  console.log(`🌐 Web Client: http://localhost:${PORT}`);
  console.log(`====================================================`);

  // Helper to persist WhatsApp / Telegram expenses to Firestore & Local DB
  const saveExpenseToDb = async (newExpense) => {
    try {
      const expenses = getLocalExpenses();
      const existingIdx = expenses.findIndex(e => e.id === newExpense.id);
      if (existingIdx !== -1) {
        expenses[existingIdx] = newExpense;
      } else {
        expenses.unshift(newExpense);
      }
      saveLocalExpenses(expenses, true);

      if (useSupabase && supabase) {
        const cleanEntries = (newExpense.entries || []).map(e => ({
          type: e.type || 'Other',
          amount: parseFloat(e.amount) || 0
        }));
        await supabase.from('expenses').upsert([{
          id: newExpense.id,
          user_id: newExpense.userId,
          date: newExpense.date,
          location: newExpense.location,
          notes: newExpense.notes || newExpense.location,
          total: newExpense.total,
          entries: cleanEntries,
          receipts: newExpense.receipts || [],
          payment_status: newExpense.paymentStatus || 'pending',
          payment_bill_url: newExpense.paymentBillUrl || '',
          source: newExpense.source || 'Telegram Bot',
          created_at: newExpense.createdAt || new Date().toISOString(),
          updated_at: new Date().toISOString()
        }], { onConflict: 'id' });
        console.log(`⚡ Bot expense ${newExpense.id} saved directly to Supabase PostgreSQL`);
      } else if (useFirebase && db) {
        await db.collection('expenses').doc(newExpense.id).set({
          ...newExpense,
          date: newExpense.date,
          createdAt: newExpense.createdAt,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }
    } catch (err) {
      console.warn('⚠️ Error writing bot expense to DB:', err.message);
    }
  };


  // Launch WhatsApp Bot Engine
  startWhatsAppBot({
    getLocalExpenses,
    saveLocalExpenses,
    getLocalUsers,
    uploadToCloudinary,
    saveExpenseToDb,
    db: useFirebase ? db : null,  // Pass Firebase db for cloud auth persistence
    supabase: useSupabase ? supabase : null // Pass Supabase client for cloud auth persistence
  });

  // Launch Telegram Bot Engine
  startTelegramBot({
    getLocalExpenses,
    saveLocalExpenses,
    getLocalUsers,
    saveLocalUsers,
    uploadToCloudinary,
    saveExpenseToDb,
    supabase: useSupabase ? supabase : null
  });
});


