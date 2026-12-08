import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Droplets,
  Dumbbell,
  Edit3,
  Flame,
  Footprints,
  Home,
  Info,
  Lock,
  LogOut,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Ruler,
  Scale,
  Search,
  Sparkles,
  Square,
  Star,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  User,
  Utensils,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  signInAnonymously,
  signInWithCustomToken,
  setPersistence,
  browserLocalPersistence,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  onSnapshot,
} from 'firebase/firestore';

// ============================================================================
// 1. CLOUD BACKEND INITIALIZATION (FIREBASE PERSISTENT AUTH + FIRESTORE)
// ============================================================================
const appId =
  (typeof __app_id !== 'undefined' && __app_id) ||
  import.meta.env.VITE_APP_ID ||
  'apex-iron-fitness';

let firebaseApp: any = null;
let auth: any = null;
let db: any = null;

function resolveFirebaseConfig() {
  if (typeof __firebase_config !== 'undefined' && __firebase_config) {
    return typeof __firebase_config === 'string'
      ? JSON.parse(__firebase_config)
      : __firebase_config;
  }
  if (import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID) {
    return {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
    };
  }
  return null;
}

try {
  const firebaseConfig = resolveFirebaseConfig();
  if (firebaseConfig) {
    firebaseApp = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
    auth = getAuth(firebaseApp);
    db = getFirestore(firebaseApp);
    setPersistence(auth, browserLocalPersistence).catch(() => {});
  }
} catch {
  firebaseApp = null;
  auth = null;
  db = null;
}

// ============================================================================
// 2. OFFLINE-FIRST INDEXEDDB STORAGE & SYNC QUEUE (USER-ISOLATED)
// ============================================================================
const IDB_NAME = 'apex_iron_offline_db';
const IDB_VERSION = 2;
const PERSISTED_USER_KEY = 'apex_iron_persisted_user';

function openOfflineDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains('userData')) {
        idb.createObjectStore('userData', { keyPath: 'key' });
      }
      if (!idb.objectStoreNames.contains('syncQueue')) {
        idb.createObjectStore('syncQueue', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetUserState(uid: string): Promise<any> {
  try {
    const idb = await openOfflineDB();
    return await new Promise((resolve) => {
      const tx = idb.transaction('userData', 'readonly');
      const req = tx.objectStore('userData').get(`state_${uid}`);
      req.onsuccess = () => resolve(req.result?.value || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function idbSaveUserState(uid: string, value: any): Promise<void> {
  try {
    const idb = await openOfflineDB();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction('userData', 'readwrite');
      tx.objectStore('userData').put({ key: `state_${uid}`, value, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Graceful fallback if storage quota is restricted
  }
}

async function idbClearUserCache(uid: string): Promise<void> {
  try {
    const idb = await openOfflineDB();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction(['userData', 'syncQueue'], 'readwrite');
      tx.objectStore('userData').delete(`state_${uid}`);
      const queueStore = tx.objectStore('syncQueue');
      const cursorReq = queueStore.openCursor();
      cursorReq.onsuccess = (e: any) => {
        const cursor = e.target.result;
        if (cursor) {
          if (cursor.value?.uid === uid) cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore cleanup errors
  }
}

async function idbEnqueueOp(op: any): Promise<void> {
  try {
    const idb = await openOfflineDB();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction('syncQueue', 'readwrite');
      tx.objectStore('syncQueue').put(op);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

async function idbGetQueueForUser(uid: string): Promise<any[]> {
  try {
    const idb = await openOfflineDB();
    return await new Promise((resolve) => {
      const tx = idb.transaction('syncQueue', 'readonly');
      const req = tx.objectStore('syncQueue').getAll();
      req.onsuccess = () => {
        const all = req.result || [];
        resolve(all.filter((item: any) => item.uid === uid).sort((a: any, b: any) => a.timestamp - b.timestamp));
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

async function idbRemoveQueueOp(id: string): Promise<void> {
  try {
    const idb = await openOfflineDB();
    await new Promise<void>((resolve) => {
      const tx = idb.transaction('syncQueue', 'readwrite');
      tx.objectStore('syncQueue').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

// ============================================================================
// 3. CONSTANTS, VERIFIED INDIAN & GLOBAL FOOD DB & METABOLIC CALCULATORS
// ============================================================================
const FITNESS_GOALS = [
  {
    id: 'weight_loss',
    label: 'Weight Loss',
    calDelta: -450,
    proteinPerKg: 1.9,
    fatRatio: 0.25,
    tip: 'Prioritize lean protein and high-fiber foods to preserve muscle while maintaining a steady calorie deficit.',
  },
  {
    id: 'maintain',
    label: 'Maintain Weight',
    calDelta: 0,
    proteinPerKg: 1.6,
    fatRatio: 0.28,
    tip: 'Keep daily calories near maintenance with balanced macronutrients and consistent activity.',
  },
  {
    id: 'weight_gain',
    label: 'Weight Gain',
    calDelta: 400,
    proteinPerKg: 1.8,
    fatRatio: 0.27,
    tip: 'Use nutrient-dense meals, healthy fats, and resistance training for sustainable weight gain.',
  },
  {
    id: 'muscle_building',
    label: 'Muscle Building',
    calDelta: 250,
    proteinPerKg: 2.0,
    fatRatio: 0.25,
    tip: 'Aim for progressive overload, 1.8â€“2.2g protein/kg, and a controlled lean calorie surplus.',
  },
];

const ACTIVITY_LEVELS = [
  { id: 'sedentary', label: 'Sedentary (Desk job, little exercise)', mult: 1.2 },
  { id: 'light', label: 'Lightly Active (1â€“3 workouts/week)', mult: 1.375 },
  { id: 'moderate', label: 'Moderately Active (3â€“5 workouts/week)', mult: 1.55 },
  { id: 'active', label: 'Very Active (6â€“7 hard workouts/week)', mult: 1.725 },
  { id: 'athlete', label: 'Athlete (2x daily training / physical job)', mult: 1.9 },
];

const MEAL_TYPES = ['Breakfast', 'Lunch', 'Evening Snacks', 'Dinner'];

// Verified nutrition values per 100g / 100ml (USDA / IFCT Indian Food Composition Tables)
const VERIFIED_FOOD_DB = [
  { id: 'roti', name: 'Whole Wheat Roti / Chapati', category: 'Indian Staples', unit: 'g', servingGrams: 40, servingLabel: '1 medium roti (40g)', cal: 297, pro: 9.8, carb: 56.0, fat: 3.7, fib: 9.2 },
  { id: 'rice_cooked', name: 'Steamed White Rice (Cooked)', category: 'Indian Staples', unit: 'g', servingGrams: 150, servingLabel: '1 katori (150g)', cal: 130, pro: 2.7, carb: 28.2, fat: 0.3, fib: 0.4 },
  { id: 'brown_rice', name: 'Brown Rice (Cooked)', category: 'Indian Staples', unit: 'g', servingGrams: 150, servingLabel: '1 katori (150g)', cal: 112, pro: 2.6, carb: 23.5, fat: 0.9, fib: 1.8 },
  { id: 'dal_tadka', name: 'Yellow Dal / Toor Dal (Cooked)', category: 'Indian Staples', unit: 'g', servingGrams: 150, servingLabel: '1 katori (150g)', cal: 118, pro: 6.8, carb: 17.5, fat: 2.5, fib: 4.5 },
  { id: 'moong_dal', name: 'Moong Dal (Cooked)', category: 'Indian Staples', unit: 'g', servingGrams: 150, servingLabel: '1 katori (150g)', cal: 105, pro: 7.0, carb: 19.1, fat: 0.4, fib: 7.6 },
  { id: 'paneer', name: 'Paneer (Fresh Cottage Cheese)', category: 'Protein & Dairy', unit: 'g', servingGrams: 100, servingLabel: '100g cubes', cal: 265, pro: 18.3, carb: 3.6, fat: 20.8, fib: 0.0 },
  { id: 'milk_toned', name: 'Toned Milk', category: 'Protein & Dairy', unit: 'ml', servingGrams: 250, servingLabel: '1 glass (250ml)', cal: 58, pro: 3.1, carb: 4.7, fat: 3.0, fib: 0.0 },
  { id: 'curd', name: 'Plain Curd / Dahi', category: 'Protein & Dairy', unit: 'g', servingGrams: 150, servingLabel: '1 bowl (150g)', cal: 61, pro: 3.5, carb: 4.7, fat: 3.3, fib: 0.0 },
  { id: 'greek_yogurt', name: 'Greek Yogurt (Plain)', category: 'Protein & Dairy', unit: 'g', servingGrams: 150, servingLabel: '1 cup (150g)', cal: 73, pro: 10.0, carb: 3.9, fat: 1.9, fib: 0.0 },
  { id: 'poha', name: 'Kanda Poha (Cooked)', category: 'Indian Breakfast', unit: 'g', servingGrams: 150, servingLabel: '1 plate (150g)', cal: 130, pro: 2.8, carb: 23.0, fat: 3.2, fib: 1.8 },
  { id: 'idli', name: 'Steamed Idli', category: 'Indian Breakfast', unit: 'g', servingGrams: 80, servingLabel: '2 medium idlis (80g)', cal: 146, pro: 4.2, carb: 29.8, fat: 0.8, fib: 1.6 },
  { id: 'dosa', name: 'Plain Dosa', category: 'Indian Breakfast', unit: 'g', servingGrams: 90, servingLabel: '1 medium dosa (90g)', cal: 168, pro: 3.9, carb: 29.0, fat: 3.7, fib: 1.5 },
  { id: 'potato_bhaji', name: 'Aloo / Potato Bhaji', category: 'Indian Sabzi', unit: 'g', servingGrams: 150, servingLabel: '1 katori (150g)', cal: 112, pro: 2.1, carb: 17.5, fat: 3.8, fib: 2.4 },
  { id: 'rajma', name: 'Rajma Curry (Cooked)', category: 'Indian Staples', unit: 'g', servingGrams: 150, servingLabel: '1 katori (150g)', cal: 127, pro: 7.5, carb: 21.0, fat: 1.6, fib: 6.4 },
  { id: 'chole', name: 'Chole / Chickpea Curry', category: 'Indian Staples', unit: 'g', servingGrams: 150, servingLabel: '1 katori (150g)', cal: 144, pro: 6.9, carb: 21.5, fat: 3.6, fib: 6.0 },
  { id: 'eggs_boiled', name: 'Whole Egg (Boiled)', category: 'Protein & Dairy', unit: 'g', servingGrams: 50, servingLabel: '1 large egg (50g)', cal: 155, pro: 12.6, carb: 1.1, fat: 10.6, fib: 0.0 },
  { id: 'egg_white', name: 'Egg White (Cooked)', category: 'Protein & Dairy', unit: 'g', servingGrams: 33, servingLabel: '1 large white (33g)', cal: 52, pro: 10.9, carb: 0.7, fat: 0.2, fib: 0.0 },
  { id: 'chicken_breast', name: 'Chicken Breast (Grilled/Boiled)', category: 'Protein & Dairy', unit: 'g', servingGrams: 150, servingLabel: '150g fillet', cal: 165, pro: 31.0, carb: 0.0, fat: 3.6, fib: 0.0 },
  { id: 'soya_chunks', name: 'Soya Chunks (Dry)', category: 'Protein & Dairy', unit: 'g', servingGrams: 50, servingLabel: '50g dry chunks', cal: 345, pro: 52.0, carb: 33.0, fat: 0.5, fib: 13.0 },
  { id: 'whey_protein', name: 'Whey Protein Isolate', category: 'Protein & Dairy', unit: 'g', servingGrams: 30, servingLabel: '1 scoop (30g)', cal: 375, pro: 82.0, carb: 5.0, fat: 2.5, fib: 0.0 },
  { id: 'oats', name: 'Rolled Oats (Dry)', category: 'Grains & Cereals', unit: 'g', servingGrams: 50, servingLabel: '1/2 cup (50g)', cal: 389, pro: 16.9, carb: 66.3, fat: 6.9, fib: 10.6 },
  { id: 'banana', name: 'Banana (Ripe)', category: 'Fruits', unit: 'g', servingGrams: 118, servingLabel: '1 medium banana (118g)', cal: 89, pro: 1.1, carb: 22.8, fat: 0.3, fib: 2.6 },
  { id: 'apple', name: 'Apple (Fresh)', category: 'Fruits', unit: 'g', servingGrams: 180, servingLabel: '1 medium apple (180g)', cal: 52, pro: 0.3, carb: 13.8, fat: 0.2, fib: 2.4 },
  { id: 'papaya', name: 'Papaya (Ripe)', category: 'Fruits', unit: 'g', servingGrams: 150, servingLabel: '1 cup cubes (150g)', cal: 43, pro: 0.5, carb: 10.8, fat: 0.3, fib: 1.7 },
  { id: 'almonds', name: 'Almonds (Raw)', category: 'Nuts & Seeds', unit: 'g', servingGrams: 28, servingLabel: '1 handful / 23 nuts (28g)', cal: 579, pro: 21.2, carb: 21.6, fat: 49.9, fib: 12.5 },
  { id: 'peanuts', name: 'Roasted Peanuts', category: 'Nuts & Seeds', unit: 'g', servingGrams: 30, servingLabel: '30g handful', cal: 585, pro: 23.7, carb: 21.5, fat: 49.7, fib: 8.0 },
  { id: 'peanut_butter', name: 'Natural Peanut Butter', category: 'Nuts & Seeds', unit: 'g', servingGrams: 32, servingLabel: '2 tbsp (32g)', cal: 588, pro: 25.1, carb: 20.0, fat: 50.4, fib: 6.0 },
  { id: 'mixed_salad', name: 'Cucumber & Tomato Salad', category: 'Vegetables', unit: 'g', servingGrams: 150, servingLabel: '1 bowl (150g)', cal: 18, pro: 0.8, carb: 3.8, fat: 0.2, fib: 1.2 },
];

function getTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftDateStr(dateStr: string, deltaDays: number) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function formatShortDate(dateStr: string) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatDuration(totalSec: number) {
  const s = Math.max(0, Math.floor(totalSec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function generateId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function estimateStrideMeters(heightCm: any) {
  const h = Number(heightCm) || 170;
  return (h * 0.415) / 100;
}

function estimateStepCalories(steps: any, weightKg: any) {
  const w = Number(weightKg) || 70;
  return Math.round((Number(steps) || 0) * 0.04 * (w / 70));
}

function calculateMetabolics(profile: any) {
  const age = Math.max(13, Number(profile?.age) || 25);
  const heightCm = Math.max(100, Number(profile?.heightCm) || 175);
  const weightKg = Math.max(25, Number(profile?.currentWeight) || 70);
  const gender = profile?.gender === 'female' ? 'female' : 'male';
  const heightM = heightCm / 100;

  const bmi = Number((weightKg / (heightM * heightM)).toFixed(1));
  let bmiCategory = 'Normal';
  if (bmi < 18.5) bmiCategory = 'Underweight';
  else if (bmi >= 25 && bmi < 30) bmiCategory = 'Overweight';
  else if (bmi >= 30) bmiCategory = 'Obese';

  // Mifflin-St Jeor Equation
  const bmrRaw = 10 * weightKg + 6.25 * heightCm - 5 * age + (gender === 'male' ? 5 : -161);
  const bmr = Math.round(bmrRaw);

  const act = ACTIVITY_LEVELS.find((a) => a.id === profile?.activityLevel) || ACTIVITY_LEVELS[2];
  const tdee = Math.round(bmr * act.mult);

  const goal = FITNESS_GOALS.find((g) => g.id === profile?.fitnessGoal) || FITNESS_GOALS[1];
  const dailyCalories = Math.max(1200, Math.round(tdee + goal.calDelta));

  const protein = Math.round(weightKg * goal.proteinPerKg);
  const fat = Math.round((dailyCalories * goal.fatRatio) / 9);
  const carbs = Math.max(50, Math.round((dailyCalories - protein * 4 - fat * 9) / 4));
  const fiber = Math.round((dailyCalories / 1000) * 14);

  return {
    bmi,
    bmiCategory,
    bmr,
    tdee,
    maintenanceCalories: tdee,
    dailyCalories,
    protein,
    carbs,
    fat,
    fiber,
  };
}

// ============================================================================
// 4. METRIC STATUS EVALUATION ENGINE (CLEAN RGB PROGRESS SYSTEM)
// ============================================================================
const TRAFFIC_STYLES: Record<string, any> = {
  red: {
    key: 'red',
    hex: '#EF4444',
    text: 'text-red-400',
    badge: 'text-red-400 bg-red-500/10 border-red-500/25',
  },
  yellow: {
    key: 'yellow',
    hex: '#EAB308',
    text: 'text-yellow-400',
    badge: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/25',
  },
  green: {
    key: 'green',
    hex: '#22C55E',
    text: 'text-green-400',
    badge: 'text-green-400 bg-green-500/10 border-green-500/25',
  },
  darkGreen: {
    key: 'darkGreen',
    hex: '#16A34A',
    text: 'text-emerald-400',
    badge: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
  },
};

function evaluateMetricStatus({
  type = 'standard',
  current = 0,
  target = 100,
  unit = '',
  fitnessGoal = 'maintain',
  startingWeight = 0,
  targetWeight = 0,
}: any) {
  if (type === 'weight') {
    const startW = Number(startingWeight) || Number(current) || 0;
    const currW = Number(current) || 0;
    const targW = Number(targetWeight) || currW;
    const totalDiff = Math.abs(targW - startW);

    if (fitnessGoal === 'maintain' || totalDiff < 0.2) {
      const drift = Number(Math.abs(currW - targW).toFixed(1));
      if (drift <= 0.5) {
        return { level: 'darkGreen', pct: 100, fillPct: 100, achieved: true, statusText: 'On Target', currentDisplay: `${currW} kg`, targetDisplay: `${targW} kg`, remainingDisplay: `${drift} kg variance` };
      }
      if (drift <= 1.5) {
        return { level: 'green', pct: 85, fillPct: 85, achieved: false, statusText: 'Stable Range', currentDisplay: `${currW} kg`, targetDisplay: `${targW} kg`, remainingDisplay: `${drift} kg from target` };
      }
      if (drift <= 3.0) {
        return { level: 'yellow', pct: 60, fillPct: 60, achieved: false, statusText: 'Slight Drift', currentDisplay: `${currW} kg`, targetDisplay: `${targW} kg`, remainingDisplay: `${drift} kg from target` };
      }
      return { level: 'red', pct: 30, fillPct: 30, achieved: false, statusText: 'Off Target', currentDisplay: `${currW} kg`, targetDisplay: `${targW} kg`, remainingDisplay: `${drift} kg from target` };
    }

    const isGain = targW > startW;
    const moved = isGain ? currW - startW : startW - currW;
    const remainingKg = Number(Math.max(0, isGain ? targW - currW : currW - targW).toFixed(1));

    if (moved < 0) {
      return { level: 'red', pct: 0, fillPct: 0, achieved: false, statusText: isGain ? 'Below Start' : 'Above Start', currentDisplay: `${currW} kg`, targetDisplay: `${targW} kg`, remainingDisplay: `${remainingKg} kg left` };
    }

    const pct = Math.min(100, Math.round((moved / totalDiff) * 100));
    if (pct >= 100 || remainingKg === 0) {
      return { level: 'darkGreen', pct: 100, fillPct: 100, achieved: true, statusText: 'Goal Achieved', currentDisplay: `${currW} kg`, targetDisplay: `${targW} kg`, remainingDisplay: '0 kg left' };
    }
    if (pct >= 80) {
      return { level: 'green', pct, fillPct: pct, achieved: false, statusText: 'Almost There', currentDisplay: `${currW} kg`, targetDisplay: `${targW} kg`, remainingDisplay: `${remainingKg} kg left` };
    }
    if (pct >= 50) {
      return { level: 'yellow', pct, fillPct: pct, achieved: false, statusText: 'Steady Progress', currentDisplay: `${currW} kg`, targetDisplay: `${targW} kg`, remainingDisplay: `${remainingKg} kg left` };
    }
    return { level: 'red', pct, fillPct: pct, achieved: false, statusText: 'In Progress', currentDisplay: `${currW} kg`, targetDisplay: `${targW} kg`, remainingDisplay: `${remainingKg} kg left` };
  }

  const safeTarget = Math.max(1, Number(target) || 1);
  const currVal = Math.max(0, Number(current) || 0);
  const rawPct = Math.round((currVal / safeTarget) * 100);
  const fillPct = Math.min(100, Math.max(0, rawPct));
  const diff = Math.round((safeTarget - currVal) * 10) / 10;

  const formatNum = (val: number) => {
    if (unit === 'L') return `${(val / 1000).toFixed(2)} L`;
    if (unit === 'steps' || unit === 'kcal') {
      return `${Math.round(val).toLocaleString()}${unit === 'kcal' ? ' kcal' : ''}`;
    }
    return `${Math.round(val * 10) / 10}${unit}`;
  };

  const currentDisplay = formatNum(currVal);
  const targetDisplay = formatNum(safeTarget);
  const remainingDisplay =
    diff >= 0 ? `${formatNum(diff)} left` : `+${formatNum(Math.abs(diff))} over`;

  if (type === 'calories') {
    if (rawPct < 50) return { level: 'red', pct: rawPct, fillPct, achieved: false, statusText: 'Low', currentDisplay, targetDisplay, remainingDisplay };
    if (rawPct < 80) return { level: 'yellow', pct: rawPct, fillPct, achieved: false, statusText: 'Building', currentDisplay, targetDisplay, remainingDisplay };
    if (rawPct < 95) return { level: 'green', pct: rawPct, fillPct, achieved: false, statusText: 'On Track', currentDisplay, targetDisplay, remainingDisplay };
    if (rawPct <= 105) return { level: 'darkGreen', pct: rawPct, fillPct: 100, achieved: true, statusText: 'Target Met', currentDisplay, targetDisplay, remainingDisplay };
    if (fitnessGoal === 'weight_loss') {
      if (rawPct <= 115) return { level: 'yellow', pct: rawPct, fillPct: 100, achieved: false, statusText: 'Above Deficit', currentDisplay, targetDisplay, remainingDisplay };
      return { level: 'red', pct: rawPct, fillPct: 100, achieved: false, statusText: 'Over Target', currentDisplay, targetDisplay, remainingDisplay };
    }
    if (fitnessGoal === 'maintain') {
      if (rawPct <= 112) return { level: 'yellow', pct: rawPct, fillPct: 100, achieved: false, statusText: 'Slightly Over', currentDisplay, targetDisplay, remainingDisplay };
      return { level: 'red', pct: rawPct, fillPct: 100, achieved: false, statusText: 'Over Maintenance', currentDisplay, targetDisplay, remainingDisplay };
    }
    if (rawPct <= 115) return { level: 'darkGreen', pct: rawPct, fillPct: 100, achieved: true, statusText: 'Surplus Met', currentDisplay, targetDisplay, remainingDisplay };
    return { level: 'yellow', pct: rawPct, fillPct: 100, achieved: false, statusText: 'High Surplus', currentDisplay, targetDisplay, remainingDisplay };
  }

  if (type === 'fat') {
    if (rawPct < 50) return { level: 'red', pct: rawPct, fillPct, achieved: false, statusText: 'Low', currentDisplay, targetDisplay, remainingDisplay };
    if (rawPct < 80) return { level: 'yellow', pct: rawPct, fillPct, achieved: false, statusText: 'Moderate', currentDisplay, targetDisplay, remainingDisplay };
    if (rawPct < 100) return { level: 'green', pct: rawPct, fillPct, achieved: false, statusText: 'On Track', currentDisplay, targetDisplay, remainingDisplay };
    if (rawPct <= 108) return { level: 'darkGreen', pct: rawPct, fillPct: 100, achieved: true, statusText: 'Target Met', currentDisplay, targetDisplay, remainingDisplay };
    if (rawPct <= 120) return { level: 'yellow', pct: rawPct, fillPct: 100, achieved: false, statusText: 'Slightly High', currentDisplay, targetDisplay, remainingDisplay };
    return { level: 'red', pct: rawPct, fillPct: 100, achieved: false, statusText: 'Excess Fat', currentDisplay, targetDisplay, remainingDisplay };
  }

  if (rawPct < 50) return { level: 'red', pct: rawPct, fillPct, achieved: false, statusText: 'Low', currentDisplay, targetDisplay, remainingDisplay };
  if (rawPct < 80) return { level: 'yellow', pct: rawPct, fillPct, achieved: false, statusText: 'Moderate', currentDisplay, targetDisplay, remainingDisplay };
  if (rawPct < 100) return { level: 'green', pct: rawPct, fillPct, achieved: false, statusText: 'On Track', currentDisplay, targetDisplay, remainingDisplay };
  return { level: 'darkGreen', pct: rawPct, fillPct: 100, achieved: true, statusText: 'Completed', currentDisplay, targetDisplay, remainingDisplay };
}

// ============================================================================
// 5. REUSABLE VISUAL COMPONENTS (CLEAN, MINIMAL RGB RINGS & GRADIENT BARS)
// ============================================================================
function useAnimatedNumber(targetValue: number, duration = 420) {
  const numericTarget = Number(targetValue) || 0;
  const [display, setDisplay] = useState(numericTarget);
  const prevRef = useRef(numericTarget);

  useEffect(() => {
    const startVal = prevRef.current;
    if (startVal === numericTarget) return;
    let rafId: number;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(startVal + (numericTarget - startVal) * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevRef.current = numericTarget;
        setDisplay(numericTarget);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      prevRef.current = numericTarget;
    };
  }, [numericTarget, duration]);

  return display;
}

function ProgressRing({
  size = 112,
  strokeWidth = 7,
  progress = 0,
  label = '',
  sublabel = '',
  accent = '#FF3030',
  useGradient = false,
  achieved = false,
}: any) {
  const clamped = Math.max(0, Math.min(100, progress));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const gradId = useMemo(() => `rgb_ring_${Math.random().toString(36).slice(2, 9)}`, []);

  return (
    <div className="relative flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        {useGradient && (
          <defs>
            <linearGradient id={gradId} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#EF4444" />
              <stop offset="52%" stopColor="#EAB308" />
              <stop offset="100%" stopColor="#22C55E" />
            </linearGradient>
          </defs>
        )}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke="#2A2A30"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke={useGradient ? `url(#${gradId})` : accent}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-all duration-500 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
        <div className="flex items-center justify-center gap-1">
          <span className="text-lg font-bold tracking-tight text-white leading-none">{label}</span>
          {achieved && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
        </div>
        {sublabel && <span className="text-[11px] font-medium text-[#A0A0A5] mt-1 leading-tight">{sublabel}</span>}
      </div>
    </div>
  );
}

function CircularMetricRing({ label, metric, icon: Icon, onClick }: any) {
  const animatedPct = Math.round(useAnimatedNumber(metric.pct));
  const style = TRAFFIC_STYLES[metric.level] || TRAFFIC_STYLES.red;

  return (
    <div
      onClick={onClick}
      className={`bg-[#151518] border border-[#303036]/80 hover:border-[#44444D] rounded-2xl p-4 sm:p-5 flex flex-col items-center text-center transition-colors duration-200 ${
        onClick ? 'cursor-pointer' : ''
      }`}
    >
      <div className="w-full flex items-center justify-between mb-3">
        <span className="text-xs font-semibold text-[#A0A0A5] flex items-center gap-1.5">
          {Icon && <Icon className="w-3.5 h-3.5 text-[#FF3030]" />}
          <span>{label}</span>
        </span>
        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${style.badge}`}>
          {metric.statusText}
        </span>
      </div>

      <ProgressRing
        size={104}
        strokeWidth={7}
        progress={metric.fillPct}
        label={`${animatedPct}%`}
        useGradient
        achieved={metric.achieved}
      />

      <div className="mt-3.5 space-y-0.5">
        <p className="text-sm font-bold text-white leading-tight">{metric.currentDisplay}</p>
        <p className="text-[11px] text-[#A0A0A5]">Target {metric.targetDisplay}</p>
      </div>
    </div>
  );
}

function HorizontalTrafficGauge({ label, metric, compact = false, onClick }: any) {
  const animatedPct = Math.round(useAnimatedNumber(metric.pct));
  const style = TRAFFIC_STYLES[metric.level] || TRAFFIC_STYLES.red;
  const fillWidth = Math.max(metric.fillPct > 0 ? 3 : 0, Math.min(100, metric.fillPct));
  const bgScale = fillWidth > 0 ? `${(100 / fillWidth) * 100}% 100%` : '100% 100%';

  return (
    <div
      onClick={onClick}
      className={`bg-[#202024]/70 border border-[#303036]/70 hover:border-[#44444D] rounded-xl ${
        compact ? 'p-3' : 'p-3.5'
      } space-y-2 transition-colors duration-200 ${onClick ? 'cursor-pointer' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-white truncate">{label}</span>
          {metric.achieved && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-semibold text-white">
            {metric.currentDisplay}{' '}
            <span className="text-[#A0A0A5] font-normal">/ {metric.targetDisplay}</span>
          </span>
          <span className={`text-[11px] font-bold min-w-[34px] text-right ${style.text}`}>
            {animatedPct}%
          </span>
        </div>
      </div>

      <div className="h-2 bg-[#0B0B0D] rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-500 ease-out"
          style={{
            width: `${fillWidth}%`,
            backgroundImage: 'linear-gradient(90deg, #EF4444 0%, #EAB308 55%, #22C55E 100%)',
            backgroundSize: bgScale,
            backgroundPosition: 'left center',
          }}
        />
      </div>

      {!compact && (
        <div className="flex items-center justify-between text-[11px] text-[#A0A0A5]">
          <span>{metric.remainingDisplay}</span>
          <span className={`font-medium ${style.text}`}>{metric.statusText}</span>
        </div>
      )}
    </div>
  );
}

function SyncStatusBadge({ isOnline, isSyncing, pendingCount, onRetry }: any) {
  if (isSyncing) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#202024] border border-[#FF3030]/50 text-[11px] font-bold text-[#FF3030]">
        <RefreshCw className="w-3 h-3 animate-spin" />
        <span>SYNCING</span>
      </div>
    );
  }
  if (!isOnline) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#202024] border border-[#FF3030]/40 text-[11px] font-bold text-[#FF3030]">
        <WifiOff className="w-3 h-3" />
        <span>OFFLINE{pendingCount > 0 ? ` â€¢ ${pendingCount}` : ''}</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onRetry}
      title={pendingCount > 0 ? 'Click to sync pending records' : 'Connected to cloud'}
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#202024] border border-[#303036] hover:border-[#44444D] text-[11px] font-bold text-white transition"
    >
      <span className="w-2 h-2 rounded-full bg-emerald-400" />
      <span>ONLINE{pendingCount > 0 ? ` â€¢ ${pendingCount}` : ''}</span>
    </button>
  );
}

function ToastBanner({ toast }: any) {
  return (
    <div className="fixed top-4 right-4 z-50">
      <div
        className={`flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-xl border text-sm font-semibold ${
          toast.type === 'error'
            ? 'bg-[#202024] border-[#FF3030] text-[#FF3030]'
            : 'bg-[#202024] border-[#303036] text-white'
        }`}
      >
        {toast.type === 'error' ? (
          <AlertTriangle className="w-4 h-4 text-[#FF3030] shrink-0" />
        ) : (
          <CheckCircle2 className="w-4 h-4 text-[#FF3030] shrink-0" />
        )}
        <span>{toast.message}</span>
      </div>
    </div>
  );
}

function LogoutConfirmModal({ pendingCount, isOnline, onSyncAndLogout, onConfirm, onCancel }: any) {
  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-[#151518] border border-[#303036] rounded-2xl p-6 space-y-4 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#FF3030]/15 border border-[#FF3030]/40 flex items-center justify-center shrink-0">
            <LogOut className="w-5 h-5 text-[#FF3030]" />
          </div>
          <div>
            <h3 className="text-base font-black text-white">Confirm Sign Out</h3>
            <p className="text-xs text-[#A0A0A5]">Your cloud records will never be deleted.</p>
          </div>
        </div>

        <p className="text-xs text-[#A0A0A5] leading-relaxed">
          Signing out clears your session and local cache from this device. Sign back in anytime to automatically restore your complete fitness history.
        </p>

        {pendingCount > 0 && (
          <div className="p-3 rounded-xl bg-[#202024] border border-[#FF3030]/40 text-xs text-[#FF3030] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              You have <strong>{pendingCount}</strong> unsynced offline record{pendingCount > 1 ? 's' : ''}.{' '}
              {isOnline ? 'Sync before signing out so nothing is lost.' : 'Reconnect to sync before signing out.'}
            </span>
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          {pendingCount > 0 && isOnline && (
            <button
              onClick={onSyncAndLogout}
              className="w-full py-2.5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-xs transition"
            >
              Sync Pending Data &amp; Sign Out
            </button>
          )}
          <div className="flex gap-2">
            <button
              onClick={onCancel}
              className="flex-1 py-2.5 rounded-xl bg-[#202024] hover:bg-[#303036] border border-[#303036] text-xs font-bold text-white transition"
            >
              Cancel
            </button>
            <button
              onClick={onConfirm}
              className="flex-1 py-2.5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-xs font-bold text-white transition"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 6. AUTHENTICATION SCREEN (PERSISTENT LOGIN + ACCOUNT RECOVERY)
// ============================================================================
function AuthScreen({ onGuestLogin, showToast }: any) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setLoading(true);
    try {
      if (!auth) {
        const localUid = `local_${btoa(email.trim().toLowerCase()).replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`;
        onGuestLogin({ uid: localUid, email: email.trim().toLowerCase(), isLocalVault: true });
        showToast(mode === 'register' ? 'Account created & signed in.' : 'Welcome back to APEX IRON.');
        return;
      }

      if (mode === 'reset') {
        await sendPasswordResetEmail(auth, email.trim());
        showToast('Password reset link sent to your email.');
        setMode('login');
      } else if (mode === 'register') {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
        showToast('Account created! Complete your body profile to begin.');
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
        showToast('Signed in. Your data is synced.');
      }
    } catch (err: any) {
      showToast(err?.message?.replace('Firebase: ', '') || 'Authentication failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleInstantSession = async () => {
    setLoading(true);
    try {
      if (auth) {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await signInWithCustomToken(auth, __initial_auth_token);
        } else {
          await signInAnonymously(auth);
        }
      } else {
        onGuestLogin({ uid: 'athlete_demo_vault', email: 'athlete@apexiron.app', isLocalVault: true });
      }
    } catch {
      onGuestLogin({ uid: 'athlete_demo_vault', email: 'athlete@apexiron.app', isLocalVault: true });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-white flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#151518] border border-[#303036] rounded-3xl p-7 sm:p-8 space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FF3030] flex items-center justify-center shrink-0">
            <Dumbbell className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-black tracking-tight">APEX IRON</h1>
            <p className="text-xs text-[#A0A0A5]">Personal Body &amp; Fitness Tracker</p>
          </div>
        </div>

        <div className="flex bg-[#202024] p-1 rounded-xl border border-[#303036]/70">
          {['login', 'register'].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`flex-1 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition ${
                mode === m ? 'bg-[#FF3030] text-white' : 'text-[#A0A0A5] hover:text-white'
              }`}
            >
              {m === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-[#A0A0A5]">Email Address</label>
            <div className="relative mt-1">
              <Mail className="w-4 h-4 text-[#A0A0A5] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl pl-10 pr-4 py-3 text-sm outline-none"
              />
            </div>
          </div>

          {mode !== 'reset' && (
            <div>
              <label className="text-xs font-semibold text-[#A0A0A5]">Password</label>
              <div className="relative mt-1">
                <Lock className="w-4 h-4 text-[#A0A0A5] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl pl-10 pr-4 py-3 text-sm outline-none"
                />
              </div>
            </div>
          )}

          {mode === 'login' && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setMode('reset')}
                className="text-xs text-[#A0A0A5] hover:text-[#FF3030] transition"
              >
                Forgot password?
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-sm transition disabled:opacity-50"
          >
            {loading
              ? 'Please wait...'
              : mode === 'reset'
              ? 'Send Reset Link'
              : mode === 'register'
              ? 'Create Account'
              : 'Sign In'}
          </button>

          {mode === 'reset' && (
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full py-2 text-xs text-[#A0A0A5] hover:text-white"
            >
              Back to Sign In
            </button>
          )}
        </form>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-[#303036]" />
          <span className="px-3 text-[11px] text-[#A0A0A5]">OR</span>
          <div className="flex-grow border-t border-[#303036]" />
        </div>

        <button
          type="button"
          onClick={handleInstantSession}
          disabled={loading}
          className="w-full py-3 rounded-xl bg-[#202024] hover:bg-[#303036] border border-[#303036] text-xs font-bold text-white transition"
        >
          Continue with Quick Persistent Session
        </button>

        <p className="text-[11px] text-[#A0A0A5] text-center leading-relaxed">
          Sessions remain signed in across refreshes and restarts until you manually sign out.
        </p>
      </div>
    </div>
  );
}

// ============================================================================
// 7. BODY PROFILE ONBOARDING (MIFFLIN-ST JEOR CALCULATOR)
// ============================================================================
function BodyProfileOnboarding({ onSave, handleLogout }: any) {
  const [form, setForm] = useState({
    fullName: '',
    age: '24',
    gender: 'male',
    heightCm: '175',
    currentWeight: '70',
    targetWeight: '75',
    fitnessGoal: 'muscle_building',
    activityLevel: 'moderate',
  });
  const [saving, setSaving] = useState(false);

  const preview = useMemo(() => calculateMetabolics(form), [form]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await onSave({
      ...form,
      age: Number(form.age),
      heightCm: Number(form.heightCm),
      currentWeight: Number(form.currentWeight),
      targetWeight: Number(form.targetWeight),
      dailyStepGoal: 8000,
      dailyWaterGoalMl: 3000,
    });
    setSaving(false);
  };

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-white py-8 px-4">
      <div className="max-w-2xl mx-auto bg-[#151518] border border-[#303036] rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <span className="text-[11px] font-bold tracking-widest text-[#FF3030] uppercase">Body Analysis</span>
            <h1 className="text-2xl font-black mt-1">Complete Your Body Profile</h1>
          </div>
          <button
            onClick={handleLogout}
            className="text-xs font-bold text-[#A0A0A5] hover:text-white px-3 py-1.5 rounded-lg bg-[#202024]"
          >
            Sign Out
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-[#A0A0A5]">Full Name</label>
              <input
                type="text"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                placeholder="e.g. Rohan Sharma"
                className="w-full mt-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-4 py-3 text-sm outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#A0A0A5]">Age (Years)</label>
              <input
                type="number"
                required
                min={13}
                max={100}
                value={form.age}
                onChange={(e) => setForm({ ...form, age: e.target.value })}
                className="w-full mt-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-4 py-3 text-sm outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#A0A0A5]">Gender</label>
              <select
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
                className="w-full mt-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-4 py-3 text-sm outline-none"
              >
                <option value="male">Male</option>
                <option value="female">Female</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-semibold text-[#A0A0A5]">Height (cm)</label>
              <input
                type="number"
                required
                min={100}
                max={250}
                value={form.heightCm}
                onChange={(e) => setForm({ ...form, heightCm: e.target.value })}
                className="w-full mt-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-4 py-3 text-sm outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#A0A0A5]">Current Weight (kg)</label>
              <input
                type="number"
                step="0.1"
                required
                min={25}
                max={300}
                value={form.currentWeight}
                onChange={(e) => setForm({ ...form, currentWeight: e.target.value })}
                className="w-full mt-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-4 py-3 text-sm outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#A0A0A5]">Target Weight (kg)</label>
              <input
                type="number"
                step="0.1"
                required
                min={25}
                max={300}
                value={form.targetWeight}
                onChange={(e) => setForm({ ...form, targetWeight: e.target.value })}
                className="w-full mt-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-4 py-3 text-sm outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-[#A0A0A5]">Fitness Goal</label>
              <select
                value={form.fitnessGoal}
                onChange={(e) => setForm({ ...form, fitnessGoal: e.target.value })}
                className="w-full mt-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-4 py-3 text-sm outline-none"
              >
                {FITNESS_GOALS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-[#A0A0A5]">Activity Level</label>
              <select
                value={form.activityLevel}
                onChange={(e) => setForm({ ...form, activityLevel: e.target.value })}
                className="w-full mt-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-4 py-3 text-sm outline-none"
              >
                {ACTIVITY_LEVELS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#202024] border border-[#303036] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#FF3030]">
                Mifflin-St Jeor Estimate
              </span>
              <span className="text-xs text-[#A0A0A5]">
                BMI: <strong className="text-white">{preview.bmi}</strong> ({preview.bmiCategory})
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="p-2.5 rounded-xl bg-[#151518]">
                <p className="text-[10px] text-[#A0A0A5] uppercase font-bold">BMR</p>
                <p className="text-base font-black text-white">{preview.bmr} kcal</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#151518]">
                <p className="text-[10px] text-[#A0A0A5] uppercase font-bold">TDEE</p>
                <p className="text-base font-black text-white">{preview.tdee} kcal</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#151518] border border-[#FF3030]/40">
                <p className="text-[10px] text-[#FF3030] uppercase font-bold">Daily Target</p>
                <p className="text-base font-black text-white">{preview.dailyCalories} kcal</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#151518]">
                <p className="text-[10px] text-[#A0A0A5] uppercase font-bold">Macros (P/C/F)</p>
                <p className="text-xs font-black text-white mt-1">
                  {preview.protein}g / {preview.carbs}g / {preview.fat}g
                </p>
              </div>
            </div>
            <p className="text-[11px] text-[#A0A0A5] flex items-start gap-1.5">
              <Info className="w-3.5 h-3.5 text-[#FF3030] shrink-0 mt-0.5" />
              <span>These estimates are for general fitness planning and are not medical diagnoses.</span>
            </p>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3.5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-sm tracking-wide transition"
          >
            {saving ? 'Saving Profile...' : 'Save & Launch Dashboard'}
          </button>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// 8. MAIN DASHBOARD TAB (CLEAN, MODERN, MINIMAL, PREMIUM)
// ============================================================================
function DashboardTab({
  profile,
  goals,
  dayNutrition,
  daySteps,
  dayWaterMl,
  startingWeight,
  currentWeight,
  targetWeight,
  weightDelta,
  onNavigate,
}: any) {
  const calPct = Math.round((dayNutrition.calories / Math.max(1, goals.calories)) * 100);
  const stepPct = Math.round((daySteps / Math.max(1, goals.steps)) * 100);
  const waterPct = Math.round((dayWaterMl / Math.max(1, goals.waterMl)) * 100);
  const overallCompletion = Math.round(
    (Math.min(100, calPct) + Math.min(100, stepPct) + Math.min(100, waterPct)) / 3
  );
  const animatedOverall = Math.round(useAnimatedNumber(overallCompletion));

  const walkDistKm = ((daySteps * estimateStrideMeters(profile.heightCm)) / 1000).toFixed(2);
  const burnedKcal = estimateStepCalories(daySteps, currentWeight);
  const remainingCal = Math.max(0, Math.round(goals.calories - dayNutrition.calories));
  const goalInfo = FITNESS_GOALS.find((g) => g.id === profile.fitnessGoal) || FITNESS_GOALS[1];

  const metrics = useMemo(
    () => ({
      calories: evaluateMetricStatus({
        type: 'calories',
        current: dayNutrition.calories,
        target: goals.calories,
        unit: 'kcal',
        fitnessGoal: profile.fitnessGoal,
      }),
      protein: evaluateMetricStatus({
        type: 'standard',
        current: dayNutrition.protein,
        target: goals.protein,
        unit: 'g',
      }),
      carbs: evaluateMetricStatus({
        type: 'standard',
        current: dayNutrition.carbs,
        target: goals.carbs,
        unit: 'g',
      }),
      fat: evaluateMetricStatus({
        type: 'fat',
        current: dayNutrition.fat,
        target: goals.fat,
        unit: 'g',
      }),
      fiber: evaluateMetricStatus({
        type: 'standard',
        current: dayNutrition.fiber,
        target: goals.fiber,
        unit: 'g',
      }),
      water: evaluateMetricStatus({
        type: 'standard',
        current: dayWaterMl,
        target: goals.waterMl,
        unit: 'L',
      }),
      steps: evaluateMetricStatus({
        type: 'standard',
        current: daySteps,
        target: goals.steps,
        unit: 'steps',
      }),
      weight: evaluateMetricStatus({
        type: 'weight',
        current: currentWeight,
        startingWeight,
        targetWeight,
        fitnessGoal: profile.fitnessGoal,
      }),
    }),
    [dayNutrition, goals, profile.fitnessGoal, dayWaterMl, daySteps, currentWeight, startingWeight, targetWeight]
  );

  const ringCards = [
    { id: 'calories', label: 'Calories', icon: Flame, metric: metrics.calories, tab: 'nutrition' },
    { id: 'protein', label: 'Protein', icon: Dumbbell, metric: metrics.protein, tab: 'nutrition' },
    { id: 'carbs', label: 'Carbs', icon: Utensils, metric: metrics.carbs, tab: 'nutrition' },
    { id: 'fat', label: 'Fats', icon: Target, metric: metrics.fat, tab: 'nutrition' },
    { id: 'steps', label: 'Steps', icon: Footprints, metric: metrics.steps, tab: 'activity' },
    { id: 'water', label: 'Water', icon: Droplets, metric: metrics.water, tab: 'activity' },
  ];

  const barMetrics = [
    { id: 'calories', label: 'Calories', metric: metrics.calories, tab: 'nutrition' },
    { id: 'protein', label: 'Protein', metric: metrics.protein, tab: 'nutrition' },
    { id: 'carbs', label: 'Carbohydrates', metric: metrics.carbs, tab: 'nutrition' },
    { id: 'fat', label: 'Fats', metric: metrics.fat, tab: 'nutrition' },
    { id: 'fiber', label: 'Fiber', metric: metrics.fiber, tab: 'nutrition' },
    { id: 'water', label: 'Water Intake', metric: metrics.water, tab: 'activity' },
    { id: 'weight', label: 'Weight Progress', metric: metrics.weight, tab: 'progress' },
  ];

  return (
    <div className="space-y-6">
      <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <span className="text-[11px] font-bold uppercase tracking-widest text-[#FF3030]">
            {goalInfo.label}
          </span>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
            Welcome back, {profile.fullName?.split(' ')[0] || 'Athlete'}
          </h1>
          <p className="text-xs text-[#A0A0A5] max-w-xl leading-relaxed">
            {remainingCal > 0
              ? `${remainingCal.toLocaleString()} kcal remaining today â€¢ ${goalInfo.tip}`
              : `Daily calorie target reached â€¢ ${goalInfo.tip}`}
          </p>
        </div>

        <div className="flex items-center gap-4 self-start sm:self-center shrink-0">
          <ProgressRing
            size={84}
            strokeWidth={6}
            progress={overallCompletion}
            label={`${animatedOverall}%`}
            sublabel="Daily Goal"
            useGradient
            achieved={overallCompletion >= 100}
          />
          <button
            onClick={() => onNavigate('nutrition')}
            className="px-4 py-2.5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-xs font-bold text-white transition-colors"
          >
            + Log Meal
          </button>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#A0A0A5]">Daily Overview</h2>
          <span className="text-[11px] text-[#A0A0A5]">Tap any metric to update</span>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
          {ringCards.map((item) => (
            <CircularMetricRing
              key={item.id}
              label={item.label}
              icon={item.icon}
              metric={item.metric}
              onClick={() => onNavigate(item.tab)}
            />
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white">Nutrition &amp; Goal Progress</h2>
            <span className="text-[11px] text-[#A0A0A5]">Red â†’ Yellow â†’ Green</span>
          </div>
          <div className="space-y-2.5">
            {barMetrics.map((item) => (
              <HorizontalTrafficGauge
                key={item.id}
                label={item.label}
                metric={item.metric}
                onClick={() => onNavigate(item.tab)}
              />
            ))}
          </div>
        </div>

        <div className="space-y-5">
          <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#A0A0A5]">Body Weight</span>
              <Scale className="w-4 h-4 text-[#FF3030]" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-[#202024]/80">
                <p className="text-[11px] text-[#A0A0A5]">Current</p>
                <p className="text-xl font-black text-white mt-0.5">{currentWeight} kg</p>
              </div>
              <div className="p-3 rounded-xl bg-[#202024]/80">
                <p className="text-[11px] text-[#A0A0A5]">Target</p>
                <p className="text-xl font-black text-[#FF3030] mt-0.5">{targetWeight} kg</p>
              </div>
            </div>

            <div className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-[#202024]/60 border border-[#303036]/60 text-xs">
              <span className="text-[#A0A0A5]">Total Change</span>
              <span className="font-bold text-white flex items-center gap-1">
                {weightDelta >= 0 ? (
                  <TrendingUp className="w-3.5 h-3.5 text-[#FF3030]" />
                ) : (
                  <TrendingDown className="w-3.5 h-3.5 text-[#FF3030]" />
                )}
                {weightDelta > 0 ? `+${weightDelta}` : weightDelta} kg
              </span>
            </div>

            <button
              onClick={() => onNavigate('progress')}
              className="w-full py-2.5 rounded-xl bg-[#202024] hover:bg-[#303036] text-xs font-bold text-white transition-colors"
            >
              Update Weight
            </button>
          </div>

          <div
            onClick={() => onNavigate('activity')}
            className="cursor-pointer bg-[#151518] border border-[#303036]/80 hover:border-[#44444D] rounded-2xl p-5 space-y-3 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-[#A0A0A5]">Activity Summary</span>
              <Activity className="w-4 h-4 text-[#FF3030]" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-[#202024]/80">
                <p className="text-[11px] text-[#A0A0A5]">Distance</p>
                <p className="text-lg font-black text-white mt-0.5">{walkDistKm} km</p>
              </div>
              <div className="p-3 rounded-xl bg-[#202024]/80">
                <p className="text-[11px] text-[#A0A0A5]">Est. Burned</p>
                <p className="text-lg font-black text-white mt-0.5">{burnedKcal} kcal</p>
              </div>
            </div>
            <p className="text-[11px] text-[#A0A0A5]">
              {daySteps.toLocaleString()} steps today â€¢ Open Step Counter â†’
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 9. NUTRITION TRACKER + AI FOOD SCANNER
// ============================================================================
function NutritionTab({
  selectedDate,
  dayFoods,
  dayNutrition,
  goals,
  fitnessGoal,
  favorites,
  onToggleFavorite,
  onSaveFood,
  onDeleteFood,
  showToast,
}: any) {
  const [search, setSearch] = useState('');
  const [selectedMeal, setSelectedMeal] = useState('Breakfast');
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [selectedFoodItem, setSelectedFoodItem] = useState<any>(null);
  const [qtyGrams, setQtyGrams] = useState('100');
  const [editingEntry, setEditingEntry] = useState<any>(null);

  const [customForm, setCustomForm] = useState({
    name: '',
    meal: 'Breakfast',
    quantityLabel: '1 serving',
    calories: '',
    protein: '',
    carbs: '',
    fat: '',
    fiber: '0',
  });

  const filteredDb = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return VERIFIED_FOOD_DB;
    return VERIFIED_FOOD_DB.filter(
      (f) => f.name.toLowerCase().includes(q) || f.category.toLowerCase().includes(q)
    );
  }, [search]);

  const handleConfirmAddDbFood = async () => {
    if (!selectedFoodItem) return;
    const grams = Math.max(1, Number(qtyGrams) || selectedFoodItem.servingGrams);
    const ratio = grams / 100;
    await onSaveFood({
      id: editingEntry?.id || generateId('food'),
      date: selectedDate,
      meal: selectedMeal,
      name: selectedFoodItem.name,
      quantityLabel: `${grams}${selectedFoodItem.unit}`,
      calories: Math.round(selectedFoodItem.cal * ratio),
      protein: Number((selectedFoodItem.pro * ratio).toFixed(1)),
      carbs: Number((selectedFoodItem.carb * ratio).toFixed(1)),
      fat: Number((selectedFoodItem.fat * ratio).toFixed(1)),
      fiber: Number((selectedFoodItem.fib * ratio).toFixed(1)),
      createdAt: editingEntry?.createdAt || Date.now(),
    });
    setSelectedFoodItem(null);
    setEditingEntry(null);
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveFood({
      id: editingEntry?.id || generateId('food'),
      date: selectedDate,
      meal: customForm.meal,
      name: customForm.name,
      quantityLabel: customForm.quantityLabel || '1 serving',
      calories: Number(customForm.calories) || 0,
      protein: Number(customForm.protein) || 0,
      carbs: Number(customForm.carbs) || 0,
      fat: Number(customForm.fat) || 0,
      fiber: Number(customForm.fiber) || 0,
      createdAt: editingEntry?.createdAt || Date.now(),
    });
    setShowCustomModal(false);
    setEditingEntry(null);
    setCustomForm({
      name: '',
      meal: selectedMeal,
      quantityLabel: '1 serving',
      calories: '',
      protein: '',
      carbs: '',
      fat: '',
      fiber: '0',
    });
  };

  const openEditEntry = (entry: any) => {
    setEditingEntry(entry);
    setCustomForm({
      name: entry.name,
      meal: entry.meal,
      quantityLabel: entry.quantityLabel || '1 serving',
      calories: String(entry.calories),
      protein: String(entry.protein),
      carbs: String(entry.carbs),
      fat: String(entry.fat),
      fiber: String(entry.fiber || 0),
    });
    setShowCustomModal(true);
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-white">Daily Nutrition Progress</h3>
          <span className="text-[11px] text-[#A0A0A5]">Targets &amp; remaining</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            { label: 'Calories', metric: evaluateMetricStatus({ type: 'calories', current: dayNutrition.calories, target: goals.calories, unit: 'kcal', fitnessGoal }) },
            { label: 'Protein', metric: evaluateMetricStatus({ type: 'standard', current: dayNutrition.protein, target: goals.protein, unit: 'g' }) },
            { label: 'Carbohydrates', metric: evaluateMetricStatus({ type: 'standard', current: dayNutrition.carbs, target: goals.carbs, unit: 'g' }) },
            { label: 'Fats', metric: evaluateMetricStatus({ type: 'fat', current: dayNutrition.fat, target: goals.fat, unit: 'g' }) },
            { label: 'Fiber', metric: evaluateMetricStatus({ type: 'standard', current: dayNutrition.fiber, target: goals.fiber, unit: 'g' }) },
          ].map((item) => (
            <HorizontalTrafficGauge key={item.label} label={item.label} metric={item.metric} compact />
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-[220px] relative">
          <Search className="w-4 h-4 text-[#A0A0A5] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Indian & global foods (Roti, Dal, Paneer, Poha, Chicken...)"
            className="w-full bg-[#151518] border border-[#303036] focus:border-[#FF3030] rounded-xl pl-10 pr-4 py-3 text-sm outline-none"
          />
        </div>
        <button
          onClick={() => {
            setEditingEntry(null);
            setCustomForm({
              name: '',
              meal: selectedMeal,
              quantityLabel: '1 serving',
              calories: '',
              protein: '',
              carbs: '',
              fat: '',
              fiber: '0',
            });
            setShowCustomModal(true);
          }}
          className="px-4 py-3 rounded-xl bg-[#202024] hover:bg-[#303036] border border-[#303036] text-xs font-bold flex items-center gap-2 transition"
        >
          <Plus className="w-4 h-4 text-[#FF3030]" /> Custom Food
        </button>
        <button
          onClick={() => setShowAiModal(true)}
          className="px-4 py-3 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-xs font-bold flex items-center gap-2 transition"
        >
          <Camera className="w-4 h-4" /> AI Food Scanner
        </button>
      </div>

      {favorites.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase text-[#A0A0A5] flex items-center gap-1.5">
            <Star className="w-3.5 h-3.5 text-[#FF3030]" /> Favorite Foods
          </p>
          <div className="flex flex-wrap gap-2">
            {favorites.map((fav: any) => (
              <button
                key={fav.name}
                onClick={() => {
                  setSelectedFoodItem(fav);
                  setQtyGrams(String(fav.servingGrams || 100));
                }}
                className="px-3 py-1.5 rounded-xl bg-[#202024] hover:border-[#FF3030] border border-[#303036] text-xs font-semibold text-white transition"
              >
                + {fav.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider">Verified Food Database</h3>
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {MEAL_TYPES.map((m) => (
              <button
                key={m}
                onClick={() => setSelectedMeal(m)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition shrink-0 ${
                  selectedMeal === m ? 'bg-[#FF3030] text-white' : 'bg-[#202024] text-[#A0A0A5] hover:text-white'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-72 overflow-y-auto pr-1">
          {filteredDb.map((item) => {
            const isFav = favorites.some((f: any) => f.name === item.name);
            return (
              <div
                key={item.id}
                className="p-3.5 rounded-xl bg-[#202024] border border-[#303036]/70 hover:border-[#44444D] transition flex flex-col justify-between gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-white leading-snug">{item.name}</p>
                    <p className="text-[11px] text-[#A0A0A5]">
                      {item.servingLabel} â€¢ {item.cal} kcal/100{item.unit}
                    </p>
                  </div>
                  <button
                    onClick={() => onToggleFavorite(item)}
                    className={`p-1 rounded-lg ${isFav ? 'text-[#FF3030]' : 'text-[#A0A0A5] hover:text-white'}`}
                    aria-label="Toggle favorite"
                  >
                    <Star className="w-4 h-4" fill={isFav ? '#FF3030' : 'none'} />
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#A0A0A5]">
                  <span>P:{item.pro}g â€¢ C:{item.carb}g â€¢ F:{item.fat}g</span>
                  <button
                    onClick={() => {
                      setSelectedFoodItem(item);
                      setQtyGrams(String(item.servingGrams));
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[#FF3030] hover:bg-[#E52323] text-white font-semibold transition"
                  >
                    Add
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {MEAL_TYPES.map((meal) => {
          const items = dayFoods.filter((f: any) => f.meal === meal);
          const mealKcal = items.reduce((sum: number, f: any) => sum + (Number(f.calories) || 0), 0);
          return (
            <div key={meal} className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-[#303036]/70 pb-3">
                <h4 className="font-bold text-sm">{meal}</h4>
                <span className="text-xs font-bold text-[#FF3030]">{Math.round(mealKcal)} kcal</span>
              </div>

              {items.length === 0 ? (
                <p className="text-xs text-[#A0A0A5] py-4 text-center">No entries logged for {meal.toLowerCase()} yet.</p>
              ) : (
                <div className="space-y-2">
                  {items.map((entry: any) => (
                    <div
                      key={entry.id}
                      className="p-3 rounded-xl bg-[#202024] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{entry.name}</p>
                        <p className="text-[11px] text-[#A0A0A5]">
                          {entry.quantityLabel} â€¢ {entry.calories} kcal â€¢ P:{entry.protein}g C:{entry.carbs}g F:{entry.fat}g
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => openEditEntry(entry)}
                          className="p-1.5 rounded-lg hover:bg-[#303036] text-[#A0A0A5] hover:text-white"
                          aria-label="Edit food"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onDeleteFood(entry.id)}
                          className="p-1.5 rounded-lg hover:bg-[#303036] text-[#A0A0A5] hover:text-[#FF3030]"
                          aria-label="Delete food"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {selectedFoodItem && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#151518] border border-[#303036] rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">{selectedFoodItem.name}</h3>
              <button onClick={() => setSelectedFoodItem(null)} className="text-[#A0A0A5] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-[#A0A0A5]">Meal</label>
                <select
                  value={selectedMeal}
                  onChange={(e) => setSelectedMeal(e.target.value)}
                  className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
                >
                  {MEAL_TYPES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-[#A0A0A5]">Quantity ({selectedFoodItem.unit})</label>
                <input
                  type="number"
                  min={1}
                  value={qtyGrams}
                  onChange={(e) => setQtyGrams(e.target.value)}
                  className="w-full mt-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-3 py-2.5 text-sm outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {[1, 2, 3].map((mult) => (
                <button
                  key={mult}
                  type="button"
                  onClick={() => setQtyGrams(String(selectedFoodItem.servingGrams * mult))}
                  className="px-3 py-1.5 rounded-lg bg-[#202024] hover:bg-[#303036] text-xs font-semibold"
                >
                  {mult}x Serving ({selectedFoodItem.servingGrams * mult}
                  {selectedFoodItem.unit})
                </button>
              ))}
            </div>

            <div className="p-3.5 rounded-xl bg-[#202024] grid grid-cols-4 gap-2 text-center">
              <div>
                <p className="text-[10px] text-[#A0A0A5] font-bold">KCAL</p>
                <p className="text-sm font-black text-[#FF3030]">
                  {Math.round((selectedFoodItem.cal * (Number(qtyGrams) || 0)) / 100)}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#A0A0A5] font-bold">PRO</p>
                <p className="text-sm font-bold">{((selectedFoodItem.pro * (Number(qtyGrams) || 0)) / 100).toFixed(1)}g</p>
              </div>
              <div>
                <p className="text-[10px] text-[#A0A0A5] font-bold">CARB</p>
                <p className="text-sm font-bold">{((selectedFoodItem.carb * (Number(qtyGrams) || 0)) / 100).toFixed(1)}g</p>
              </div>
              <div>
                <p className="text-[10px] text-[#A0A0A5] font-bold">FAT</p>
                <p className="text-sm font-bold">{((selectedFoodItem.fat * (Number(qtyGrams) || 0)) / 100).toFixed(1)}g</p>
              </div>
            </div>

            <button
              onClick={handleConfirmAddDbFood}
              className="w-full py-3 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-sm transition"
            >
              Add to {selectedMeal}
            </button>
          </div>
        </div>
      )}

      {showCustomModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCustom}
            className="w-full max-w-md bg-[#151518] border border-[#303036] rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base">{editingEntry ? 'Edit Food Entry' : 'Add Custom Food'}</h3>
              <button type="button" onClick={() => setShowCustomModal(false)} className="text-[#A0A0A5] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                required
                placeholder="Food Name (e.g. Homemade Protein Shake)"
                value={customForm.name}
                onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
                className="w-full bg-[#202024] border border-[#303036] rounded-xl px-3.5 py-2.5 text-sm outline-none"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={customForm.meal}
                  onChange={(e) => setCustomForm({ ...customForm, meal: e.target.value })}
                  className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
                >
                  {MEAL_TYPES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Serving (e.g. 250ml)"
                  value={customForm.quantityLabel}
                  onChange={(e) => setCustomForm({ ...customForm, quantityLabel: e.target.value })}
                  className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  required
                  min={0}
                  placeholder="Calories (kcal)"
                  value={customForm.calories}
                  onChange={(e) => setCustomForm({ ...customForm, calories: e.target.value })}
                  className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
                />
                <input
                  type="number"
                  step="0.1"
                  required
                  min={0}
                  placeholder="Protein (g)"
                  value={customForm.protein}
                  onChange={(e) => setCustomForm({ ...customForm, protein: e.target.value })}
                  className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
                />
                <input
                  type="number"
                  step="0.1"
                  required
                  min={0}
                  placeholder="Carbs (g)"
                  value={customForm.carbs}
                  onChange={(e) => setCustomForm({ ...customForm, carbs: e.target.value })}
                  className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
                />
                <input
                  type="number"
                  step="0.1"
                  required
                  min={0}
                  placeholder="Fat (g)"
                  value={customForm.fat}
                  onChange={(e) => setCustomForm({ ...customForm, fat: e.target.value })}
                  className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-sm transition"
            >
              Save Food Entry
            </button>
          </form>
        </div>
      )}

      {showAiModal && (
        <AiFoodScannerModal
          selectedMeal={selectedMeal}
          selectedDate={selectedDate}
          onSaveFood={onSaveFood}
          onClose={() => setShowAiModal(false)}
          showToast={showToast}
        />
      )}
    </div>
  );
}

function AiFoodScannerModal({ selectedMeal, selectedDate, onSaveFood, onClose }: any) {
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState('image/jpeg');
  const [scanning, setScanning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [estimate, setEstimate] = useState<any>(null);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    setEstimate(null);
    setImageMime(file.type || 'image/jpeg');
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      setImagePreview(result);
      setImageBase64(result.split(',')[1] || '');
    };
    reader.readAsDataURL(file);
  };

  const runScan = async () => {
    if (!imageBase64) return;
    setScanning(true);
    setErrorMsg('');
    try {
      const endpoint = import.meta.env.VITE_AI_SCANNER_ENDPOINT || '/api/scan-food';
      if (!endpoint) {
        throw new Error(
          'AI recognition backend endpoint (VITE_AI_SCANNER_ENDPOINT) is not configured. Connect a secure serverless API route on Vercel to enable live AI photo recognition without exposing secret keys.'
        );
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mimeType: imageMime, imageBase64 }),
      });

      if (!res.ok) {
        throw new Error('AI recognition service returned an error. Verify your backend API credentials.');
      }
      const data = await res.json();

      setEstimate({
        name: data.name || 'Estimated Meal',
        quantityLabel: `${data.servingSize || '1 serving'} (AI Estimate)`,
        calories: Math.round(Number(data.calories) || 0),
        protein: Number((Number(data.protein) || 0).toFixed(1)),
        carbs: Number((Number(data.carbs) || 0).toFixed(1)),
        fat: Number((Number(data.fat) || 0).toFixed(1)),
        meal: selectedMeal,
      });
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#151518] border border-[#303036] rounded-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#FF3030]" />
            <h3 className="font-bold text-base">AI Food Scanner</h3>
          </div>
          <button onClick={onClose} className="text-[#A0A0A5] hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <label className="block border-2 border-dashed border-[#303036] hover:border-[#FF3030] rounded-2xl p-6 text-center cursor-pointer transition">
          <input type="file" accept="image/*" capture="environment" onChange={handleFile} className="hidden" />
          {imagePreview ? (
            <img src={imagePreview} alt="Food preview" className="w-full h-44 object-cover rounded-xl" />
          ) : (
            <div className="space-y-2">
              <Upload className="w-8 h-8 text-[#FF3030] mx-auto" />
              <p className="text-xs font-semibold text-white">Tap to upload or capture a meal photo</p>
              <p className="text-[11px] text-[#A0A0A5]">AI nutrition values are estimates you can review</p>
            </div>
          )}
        </label>

        {imagePreview && !estimate && (
          <button
            onClick={runScan}
            disabled={scanning}
            className="w-full py-3 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-sm disabled:opacity-50 transition"
          >
            {scanning ? 'Analyzing Photo...' : 'Analyze Food Photo'}
          </button>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-[#202024] border border-[#FF3030]/40 text-xs text-[#A0A0A5] space-y-1.5">
            <p className="font-bold text-[#FF3030] flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" /> AI Setup Requirement
            </p>
            <p className="leading-relaxed">{errorMsg}</p>
          </div>
        )}

        {estimate && (
          <div className="space-y-3 pt-2 border-t border-[#303036]">
            <p className="text-[11px] font-bold text-[#FF3030] uppercase">
              AI Estimate â€” Review &amp; Edit Before Saving
            </p>
            <input
              type="text"
              value={estimate.name}
              onChange={(e) => setEstimate({ ...estimate, name: e.target.value })}
              className="w-full bg-[#202024] border border-[#303036] rounded-xl px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                value={estimate.calories}
                onChange={(e) => setEstimate({ ...estimate, calories: Number(e.target.value) })}
                placeholder="Calories"
                className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={estimate.protein}
                onChange={(e) => setEstimate({ ...estimate, protein: Number(e.target.value) })}
                placeholder="Protein (g)"
                className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={estimate.carbs}
                onChange={(e) => setEstimate({ ...estimate, carbs: Number(e.target.value) })}
                placeholder="Carbs (g)"
                className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={estimate.fat}
                onChange={(e) => setEstimate({ ...estimate, fat: Number(e.target.value) })}
                placeholder="Fat (g)"
                className="bg-[#202024] border border-[#303036] rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <button
              onClick={async () => {
                await onSaveFood({
                  id: generateId('food'),
                  date: selectedDate,
                  ...estimate,
                  fiber: 0,
                  isAiEstimate: true,
                  createdAt: Date.now(),
                });
                onClose();
              }}
              className="w-full py-3 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-sm transition"
            >
              Save Verified Estimate
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 10. ACTIVITY TAB (AUTOMATIC STEP COUNTER + WALKING SESSION + WATER TRACKER)
// ============================================================================
function ActivityTab({
  selectedDate,
  profile,
  goals,
  daySteps,
  stepLogs,
  walkingSessions,
  dayWaterMl,
  waterLogs,
  onAddManualSteps,
  onDeleteStepLog,
  onSaveWalkingSession,
  onDeleteWalkingSession,
  onAddWater,
  onDeleteWater,
  showToast,
}: any) {
  const [sessionState, setSessionState] = useState<'idle' | 'walking' | 'paused'>('idle');
  const [liveSteps, setLiveSteps] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [sensorStatus, setSensorStatus] = useState('ready');
  const [manualStepsInput, setManualStepsInput] = useState('');
  const [customWaterInput, setCustomWaterInput] = useState('');

  const sessionStartTimeRef = useRef<number | null>(null);
  const lastStepTsRef = useRef(0);
  const gravityRef = useRef(9.81);
  const motionEventReceivedRef = useRef(false);
  const sessionStateRef = useRef(sessionState);
  sessionStateRef.current = sessionState;

  useEffect(() => {
    if (sessionState !== 'walking') return;
    const timer = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [sessionState]);

  useEffect(() => {
    if (sessionState !== 'walking') return;

    const handleMotion = (event: DeviceMotionEvent) => {
      const acc = event.accelerationIncludingGravity || event.acceleration;
      if (!acc) return;
      const x = acc.x || 0;
      const y = acc.y || 0;
      const z = acc.z || 0;
      if (x === 0 && y === 0 && z === 0) return;

      motionEventReceivedRef.current = true;
      setSensorStatus('active');

      const magnitude = Math.sqrt(x * x + y * y + z * z);
      gravityRef.current = 0.9 * gravityRef.current + 0.1 * magnitude;
      const linearDelta = magnitude - gravityRef.current;

      const now = Date.now();
      if (linearDelta > 1.8 && now - lastStepTsRef.current > 320) {
        lastStepTsRef.current = now;
        if (sessionStateRef.current === 'walking') {
          setLiveSteps((prev) => prev + 1);
        }
      }
    };

    window.addEventListener('devicemotion', handleMotion);
    const checkTimeout = setTimeout(() => {
      if (!motionEventReceivedRef.current) setSensorStatus('unavailable');
    }, 2500);

    return () => {
      window.removeEventListener('devicemotion', handleMotion);
      clearTimeout(checkTimeout);
    };
  }, [sessionState]);

  const startWalking = async () => {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      setSensorStatus('unavailable');
      showToast('Physical motion sensors are unavailable on this device. Use manual step entry below.', 'error');
      return;
    }

    const dmEvent = window.DeviceMotionEvent as any;
    if (typeof dmEvent.requestPermission === 'function') {
      try {
        const perm = await dmEvent.requestPermission();
        if (perm !== 'granted') {
          setSensorStatus('denied');
          showToast('Motion sensor permission denied. Enable Motion & Fitness access or use manual entry.', 'error');
          return;
        }
      } catch {
        setSensorStatus('denied');
        showToast('Could not request motion sensor permission.', 'error');
        return;
      }
    }

    motionEventReceivedRef.current = false;
    setLiveSteps(0);
    setElapsedSeconds(0);
    sessionStartTimeRef.current = Date.now();
    setSensorStatus('active');
    setSessionState('walking');
    showToast('Walking session started.');
  };

  const pauseWalking = () => setSessionState('paused');
  const resumeWalking = () => setSessionState('walking');

  const stopAndSaveWalking = async () => {
    const stepsToSave = liveSteps;
    const durationSec = elapsedSeconds;
    const strideM = estimateStrideMeters(profile.heightCm);
    const distKm = Number(((stepsToSave * strideM) / 1000).toFixed(2));
    const kcal = estimateStepCalories(stepsToSave, profile.currentWeight);

    setSessionState('idle');
    setLiveSteps(0);
    setElapsedSeconds(0);

    if (stepsToSave === 0 && durationSec < 5) {
      showToast('Session ended with 0 steps detected.', 'error');
      return;
    }

    await onSaveWalkingSession({
      id: `walk_${sessionStartTimeRef.current || Date.now()}`,
      date: selectedDate,
      steps: stepsToSave,
      durationSec,
      distanceKm: distKm,
      caloriesBurned: kcal,
      createdAt: Date.now(),
    });
  };

  const liveDistanceKm = ((liveSteps * estimateStrideMeters(profile.heightCm)) / 1000).toFixed(2);
  const liveCalories = estimateStepCalories(liveSteps, profile.currentWeight);
  const combinedTodaySteps = daySteps + (sessionState !== 'idle' ? liveSteps : 0);
  const stepProgressPct = Math.round((combinedTodaySteps / Math.max(1, goals.steps)) * 100);

  const stepsMetric = useMemo(
    () =>
      evaluateMetricStatus({
        type: 'standard',
        current: combinedTodaySteps,
        target: goals.steps,
        unit: 'steps',
      }),
    [combinedTodaySteps, goals.steps]
  );

  const waterMetric = useMemo(
    () =>
      evaluateMetricStatus({
        type: 'standard',
        current: dayWaterMl,
        target: goals.waterMl,
        unit: 'L',
      }),
    [dayWaterMl, goals.waterMl]
  );

  const weeklyStepData = useMemo(() => {
    const arr = [];
    for (let i = 6; i >= 0; i--) {
      const dStr = shiftDateStr(selectedDate, -i);
      const mSteps = stepLogs.filter((s: any) => s.date === dStr).reduce((acc: number, s: any) => acc + (Number(s.steps) || 0), 0);
      const wSteps = walkingSessions.filter((s: any) => s.date === dStr).reduce((acc: number, s: any) => acc + (Number(s.steps) || 0), 0);
      arr.push({ date: formatShortDate(dStr), steps: mSteps + wSteps });
    }
    return arr;
  }, [stepLogs, walkingSessions, selectedDate]);

  const dayWaterEntries = waterLogs
    .filter((w: any) => w.date === selectedDate)
    .sort((a: any, b: any) => (b.createdAt || 0) - (a.createdAt || 0));

  const daySessions = walkingSessions
    .filter((s: any) => s.date === selectedDate)
    .sort((a: any, b: any) => (b.createdAt || 0) - (a.createdAt || 0));

  const dayManualSteps = stepLogs
    .filter((s: any) => s.date === selectedDate)
    .sort((a: any, b: any) => (b.createdAt || 0) - (a.createdAt || 0));

  return (
    <div className="space-y-6">
      <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-widest text-[#FF3030]">
              Accelerometer Pedometer
            </span>
            <h2 className="text-xl font-black mt-0.5">Automatic Step Counter</h2>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-[11px] font-bold border ${
              sessionState === 'walking'
                ? 'bg-[#FF3030]/15 border-[#FF3030] text-[#FF3030]'
                : 'bg-[#202024] border-[#303036] text-[#A0A0A5]'
            }`}
          >
            {sessionState === 'walking' ? 'TRACKING LIVE' : sessionState === 'paused' ? 'PAUSED' : 'READY'}
          </span>
        </div>

        <div className="flex flex-col md:flex-row items-center gap-6">
          <ProgressRing
            size={156}
            strokeWidth={9}
            progress={stepProgressPct}
            label={sessionState !== 'idle' ? liveSteps.toLocaleString() : combinedTodaySteps.toLocaleString()}
            sublabel={sessionState !== 'idle' ? 'Session Steps' : `of ${goals.steps.toLocaleString()}`}
            useGradient
            achieved={stepsMetric.achieved}
          />

          <div className="flex-1 w-full space-y-4">
            <HorizontalTrafficGauge label="Daily Steps Progress" metric={stepsMetric} compact />

            <div className="grid grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl bg-[#202024] text-center">
                <Clock className="w-4 h-4 text-[#FF3030] mx-auto mb-1" />
                <p className="text-[10px] font-bold text-[#A0A0A5] uppercase">Duration</p>
                <p className="text-base font-black">{formatDuration(elapsedSeconds)}</p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#202024] text-center">
                <Footprints className="w-4 h-4 text-[#FF3030] mx-auto mb-1" />
                <p className="text-[10px] font-bold text-[#A0A0A5] uppercase">Distance</p>
                <p className="text-base font-black">
                  {sessionState !== 'idle'
                    ? liveDistanceKm
                    : ((combinedTodaySteps * estimateStrideMeters(profile.heightCm)) / 1000).toFixed(2)}{' '}
                  km
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[#202024] text-center">
                <Flame className="w-4 h-4 text-[#FF3030] mx-auto mb-1" />
                <p className="text-[10px] font-bold text-[#A0A0A5] uppercase">Burned</p>
                <p className="text-base font-black">
                  {sessionState !== 'idle'
                    ? liveCalories
                    : estimateStepCalories(combinedTodaySteps, profile.currentWeight)}{' '}
                  kcal
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              {sessionState === 'idle' && (
                <button
                  onClick={startWalking}
                  className="flex-1 py-3 px-5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-sm flex items-center justify-center gap-2 transition"
                >
                  <Play className="w-4 h-4 fill-white" /> Start Walking
                </button>
              )}
              {sessionState === 'walking' && (
                <>
                  <button
                    onClick={pauseWalking}
                    className="flex-1 py-3 px-5 rounded-xl bg-[#303036] hover:bg-[#3e3e46] text-white font-bold text-sm flex items-center justify-center gap-2 transition"
                  >
                    <Pause className="w-4 h-4" /> Pause
                  </button>
                  <button
                    onClick={stopAndSaveWalking}
                    className="flex-1 py-3 px-5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-sm flex items-center justify-center gap-2 transition"
                  >
                    <Square className="w-4 h-4 fill-white" /> Stop &amp; Save
                  </button>
                </>
              )}
              {sessionState === 'paused' && (
                <>
                  <button
                    onClick={resumeWalking}
                    className="flex-1 py-3 px-5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-white font-bold text-sm flex items-center justify-center gap-2 transition"
                  >
                    <Play className="w-4 h-4 fill-white" /> Resume
                  </button>
                  <button
                    onClick={stopAndSaveWalking}
                    className="flex-1 py-3 px-5 rounded-xl bg-[#202024] border border-[#FF3030] text-[#FF3030] font-bold text-sm flex items-center justify-center gap-2 transition"
                  >
                    <Square className="w-4 h-4" /> Stop &amp; Save
                  </button>
                </>
              )}
            </div>

            {sensorStatus === 'unavailable' && (
              <div className="p-3 rounded-xl bg-[#202024] border border-[#FF3030]/40 text-xs text-[#A0A0A5] flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-[#FF3030] shrink-0 mt-0.5" />
                <span>
                  No physical accelerometer signal detected (normal on desktop browsers). We never simulate fake stepsâ€”use manual step entry below or open on a mobile device.
                </span>
              </div>
            )}

            <p className="text-[11px] text-[#A0A0A5] flex items-start gap-1.5">
              <Info className="w-3.5 h-3.5 text-[#FF3030] shrink-0 mt-0.5" />
              <span>
                Browser PWAs track steps only while active in the foreground. For 24/7 background sync, integrate Android Health Connect or Apple Health natively.
              </span>
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
          <h3 className="text-xs font-bold uppercase tracking-wider">Manual Step Entry &amp; History</h3>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!manualStepsInput || Number(manualStepsInput) <= 0) return;
              await onAddManualSteps(Number(manualStepsInput));
              setManualStepsInput('');
            }}
            className="flex gap-2"
          >
            <input
              type="number"
              min={1}
              placeholder="Enter steps (e.g. 2500)"
              value={manualStepsInput}
              onChange={(e) => setManualStepsInput(e.target.value)}
              className="flex-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-3.5 py-2.5 text-sm outline-none"
            />
            <button
              type="submit"
              className="px-4 py-2.5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-xs font-bold text-white transition"
            >
              Add Steps
            </button>
          </form>

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {daySessions.map((s: any) => (
              <div key={s.id} className="p-3 rounded-xl bg-[#202024] flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-white">
                    Walking Session â€¢ {s.steps.toLocaleString()} steps
                  </p>
                  <p className="text-[11px] text-[#A0A0A5]">
                    {formatDuration(s.durationSec)} â€¢ {s.distanceKm} km â€¢ {s.caloriesBurned} kcal
                  </p>
                </div>
                <button
                  onClick={() => onDeleteWalkingSession(s.id)}
                  className="p-1.5 text-[#A0A0A5] hover:text-[#FF3030]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {dayManualSteps.map((s: any) => (
              <div key={s.id} className="p-3 rounded-xl bg-[#202024] flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-white">Manual Entry â€¢ {s.steps.toLocaleString()} steps</p>
                  <p className="text-[11px] text-[#A0A0A5]">
                    {((s.steps * estimateStrideMeters(profile.heightCm)) / 1000).toFixed(2)} km est.
                  </p>
                </div>
                <button onClick={() => onDeleteStepLog(s.id)} className="p-1.5 text-[#A0A0A5] hover:text-[#FF3030]">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {daySessions.length === 0 && dayManualSteps.length === 0 && (
              <p className="text-xs text-[#A0A0A5] text-center py-4">No steps logged on this date.</p>
            )}
          </div>
        </div>

        <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-2">
              <Droplets className="w-4 h-4 text-[#FF3030]" /> Water Tracker
            </h3>
            <span className="text-xs font-bold text-white">
              {(dayWaterMl / 1000).toFixed(2)} L / {(goals.waterMl / 1000).toFixed(1)} L
            </span>
          </div>

          <HorizontalTrafficGauge label="Hydration Status" metric={waterMetric} compact />

          <div className="grid grid-cols-3 gap-2">
            {[250, 500, 750].map((ml) => (
              <button
                key={ml}
                onClick={() => onAddWater(ml)}
                className="py-2.5 rounded-xl bg-[#202024] hover:bg-[#303036] border border-[#303036] text-xs font-bold text-white transition"
              >
                +{ml} ml
              </button>
            ))}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!customWaterInput || Number(customWaterInput) <= 0) return;
              await onAddWater(Number(customWaterInput));
              setCustomWaterInput('');
            }}
            className="flex gap-2"
          >
            <input
              type="number"
              min={50}
              placeholder="Custom ml"
              value={customWaterInput}
              onChange={(e) => setCustomWaterInput(e.target.value)}
              className="flex-1 bg-[#202024] border border-[#303036] rounded-xl px-3.5 py-2 text-sm outline-none"
            />
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-xs font-bold text-white transition">
              Add
            </button>
          </form>

          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {dayWaterEntries.map((w: any) => (
              <div key={w.id} className="px-3 py-2 rounded-xl bg-[#202024] flex items-center justify-between text-xs">
                <span className="font-semibold text-white">{w.amountMl} ml</span>
                <button onClick={() => onDeleteWater(w.id)} className="text-[#A0A0A5] hover:text-[#FF3030]">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
        <h3 className="text-xs font-bold uppercase tracking-wider">7-Day Step Report</h3>
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={weeklyStepData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#303036" vertical={false} />
              <XAxis dataKey="date" stroke="#A0A0A5" fontSize={11} />
              <YAxis stroke="#A0A0A5" fontSize={11} />
              <Tooltip
                contentStyle={{ backgroundColor: '#202024', border: '1px solid #303036', borderRadius: 12, color: '#fff' }}
              />
              <Bar dataKey="steps" fill="#FF3030" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 11. PROGRESS TAB (WEIGHT TRACKER + BODY MEASUREMENTS + FITNESS REPORTS)
// ============================================================================
function ProgressTab({
  selectedDate,
  profile,
  sortedWeights,
  startingWeight,
  currentWeight,
  targetWeight,
  weightDelta,
  measurements,
  foodLogs,
  onSaveWeight,
  onDeleteWeight,
  onSaveMeasurement,
  onDeleteMeasurement,
}: any) {
  const [subTab, setSubTab] = useState('weight');
  const [range, setRange] = useState('30');
  const [weightInput, setWeightInput] = useState(String(currentWeight || ''));
  const [measForm, setMeasForm] = useState<Record<string, string>>({
    chest: '',
    waist: '',
    arms: '',
    thighs: '',
    shoulders: '',
    hips: '',
  });

  const filteredWeights = useMemo(() => {
    if (range === 'all') return sortedWeights;
    const cutoff = shiftDateStr(getTodayStr(), -Number(range));
    return sortedWeights.filter((w: any) => (w.date || '') >= cutoff);
  }, [sortedWeights, range]);

  const remainingToTarget = Number((targetWeight - currentWeight).toFixed(1));

  const weightMetric = useMemo(
    () =>
      evaluateMetricStatus({
        type: 'weight',
        current: currentWeight,
        startingWeight,
        targetWeight,
        fitnessGoal: profile.fitnessGoal,
      }),
    [currentWeight, startingWeight, targetWeight, profile.fitnessGoal]
  );

  const sortedMeasurements = useMemo(
    () => [...measurements].sort((a: any, b: any) => (a.date || '').localeCompare(b.date || '')),
    [measurements]
  );

  const nutritionReportData = useMemo(() => {
    const arr = [];
    for (let i = 13; i >= 0; i--) {
      const dStr = shiftDateStr(selectedDate, -i);
      const dayItems = foodLogs.filter((f: any) => f.date === dStr);
      arr.push({
        date: formatShortDate(dStr),
        calories: Math.round(dayItems.reduce((s: number, f: any) => s + (Number(f.calories) || 0), 0)),
        protein: Math.round(dayItems.reduce((s: number, f: any) => s + (Number(f.protein) || 0), 0)),
      });
    }
    return arr;
  }, [foodLogs, selectedDate]);

  return (
    <div className="space-y-6">
      <div className="flex gap-2 bg-[#151518] p-1.5 rounded-2xl border border-[#303036]/80 w-fit">
        {[
          { id: 'weight', label: 'Weight Tracker' },
          { id: 'measurements', label: 'Measurements' },
          { id: 'reports', label: 'Fitness Reports' },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setSubTab(t.id)}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition ${
              subTab === t.id ? 'bg-[#FF3030] text-white' : 'text-[#A0A0A5] hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'weight' && (
        <div className="space-y-5">
          <HorizontalTrafficGauge label="Weight Goal Progress" metric={weightMetric} />

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl bg-[#151518] border border-[#303036]/80">
              <p className="text-[10px] font-bold text-[#A0A0A5] uppercase">Starting</p>
              <p className="text-xl font-black mt-0.5">{startingWeight} kg</p>
            </div>
            <div className="p-4 rounded-2xl bg-[#151518] border border-[#303036]/80">
              <p className="text-[10px] font-bold text-[#A0A0A5] uppercase">Current</p>
              <p className="text-xl font-black text-white mt-0.5">{currentWeight} kg</p>
            </div>
            <div className="p-4 rounded-2xl bg-[#151518] border border-[#303036]/80">
              <p className="text-[10px] font-bold text-[#A0A0A5] uppercase">Target</p>
              <p className="text-xl font-black text-[#FF3030] mt-0.5">{targetWeight} kg</p>
            </div>
            <div className="p-4 rounded-2xl bg-[#151518] border border-[#303036]/80">
              <p className="text-[10px] font-bold text-[#A0A0A5] uppercase">Change / Left</p>
              <p className="text-sm font-bold mt-1">
                {weightDelta > 0 ? `+${weightDelta}` : weightDelta} kg â€¢ {Math.abs(remainingToTarget)} kg left
              </p>
            </div>
          </div>

          <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-xs font-bold uppercase tracking-wider">Weight Trend</h3>
              <div className="flex gap-1.5">
                {[
                  { id: '7', label: '7D' },
                  { id: '30', label: '30D' },
                  { id: '90', label: '90D' },
                  { id: 'all', label: 'All' },
                ].map((r) => (
                  <button
                    key={r.id}
                    onClick={() => setRange(r.id)}
                    className={`px-3 py-1 rounded-lg text-xs font-bold ${
                      range === r.id ? 'bg-[#FF3030] text-white' : 'bg-[#202024] text-[#A0A0A5]'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="h-60 w-full">
              {filteredWeights.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-[#A0A0A5]">
                  Log your weight below to see your progress graph.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={filteredWeights.map((w: any) => ({ date: formatShortDate(w.date), weight: Number(w.weight) }))}>
                    <defs>
                      <linearGradient id="weightRed" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#FF3030" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#FF3030" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#303036" vertical={false} />
                    <XAxis dataKey="date" stroke="#A0A0A5" fontSize={11} />
                    <YAxis domain={['auto', 'auto']} stroke="#A0A0A5" fontSize={11} />
                    <Tooltip
                      contentStyle={{ backgroundColor: '#202024', border: '1px solid #303036', borderRadius: 12, color: '#fff' }}
                    />
                    <Area type="monotone" dataKey="weight" stroke="#FF3030" strokeWidth={2.5} fill="url(#weightRed)" />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider">Log Weight ({formatShortDate(selectedDate)})</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!weightInput || Number(weightInput) <= 0) return;
                await onSaveWeight({
                  id: generateId('weight'),
                  date: selectedDate,
                  weight: Number(weightInput),
                  createdAt: Date.now(),
                });
              }}
              className="flex gap-2"
            >
              <input
                type="number"
                step="0.1"
                required
                value={weightInput}
                onChange={(e) => setWeightInput(e.target.value)}
                placeholder="Weight in kg"
                className="flex-1 bg-[#202024] border border-[#303036] focus:border-[#FF3030] rounded-xl px-4 py-2.5 text-sm outline-none"
              />
              <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-xs font-bold text-white transition">
                Save Weight
              </button>
            </form>

            <div className="space-y-2 max-h-56 overflow-y-auto">
              {[...sortedWeights].reverse().map((w: any) => (
                <div key={w.id} className="p-3 rounded-xl bg-[#202024] flex items-center justify-between text-xs">
                  <span className="font-bold text-white">{w.weight} kg</span>
                  <div className="flex items-center gap-3">
                    <span className="text-[#A0A0A5]">{w.date}</span>
                    <button onClick={() => onDeleteWeight(w.id)} className="text-[#A0A0A5] hover:text-[#FF3030]">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'measurements' && (
        <div className="space-y-5">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await onSaveMeasurement({
                id: generateId('meas'),
                date: selectedDate,
                chest: Number(measForm.chest) || 0,
                waist: Number(measForm.waist) || 0,
                arms: Number(measForm.arms) || 0,
                thighs: Number(measForm.thighs) || 0,
                shoulders: Number(measForm.shoulders) || 0,
                hips: Number(measForm.hips) || 0,
                createdAt: Date.now(),
              });
              setMeasForm({ chest: '', waist: '', arms: '', thighs: '', shoulders: '', hips: '' });
            }}
            className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4"
          >
            <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-2">
              <Ruler className="w-4 h-4 text-[#FF3030]" /> Record Body Measurements (cm)
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {['chest', 'waist', 'arms', 'thighs', 'shoulders', 'hips'].map((field) => (
                <div key={field}>
                  <label className="text-[11px] font-semibold uppercase text-[#A0A0A5]">{field} (cm)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={measForm[field]}
                    onChange={(e) => setMeasForm({ ...measForm, [field]: e.target.value })}
                    placeholder="0.0"
                    className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2 text-sm outline-none"
                  />
                </div>
              ))}
            </div>
            <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-xs font-bold text-white transition">
              Save Measurements
            </button>
          </form>

          {sortedMeasurements.length > 0 && (
            <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
              <h3 className="text-xs font-bold uppercase tracking-wider">Measurement History</h3>
              <div className="space-y-2">
                {[...sortedMeasurements].reverse().map((m: any) => (
                  <div key={m.id} className="p-3.5 rounded-xl bg-[#202024] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-bold text-[#FF3030]">{m.date}</p>
                      <p className="text-[#A0A0A5] mt-0.5">
                        Chest: {m.chest}cm â€¢ Waist: {m.waist}cm â€¢ Arms: {m.arms}cm â€¢ Thighs: {m.thighs}cm â€¢ Shoulders: {m.shoulders}cm â€¢ Hips: {m.hips}cm
                      </p>
                    </div>
                    <button onClick={() => onDeleteMeasurement(m.id)} className="text-[#A0A0A5] hover:text-[#FF3030]">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'reports' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider">14-Day Calorie Intake (kcal)</h3>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={nutritionReportData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303036" vertical={false} />
                  <XAxis dataKey="date" stroke="#A0A0A5" fontSize={10} />
                  <YAxis stroke="#A0A0A5" fontSize={10} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#202024', border: '1px solid #303036', borderRadius: 12, color: '#fff' }}
                  />
                  <Bar dataKey="calories" fill="#FF3030" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider">14-Day Protein Intake (g)</h3>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={nutritionReportData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#303036" vertical={false} />
                  <XAxis dataKey="date" stroke="#A0A0A5" fontSize={10} />
                  <YAxis stroke="#A0A0A5" fontSize={10} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#202024', border: '1px solid #303036', borderRadius: 12, color: '#fff' }}
                  />
                  <Line type="monotone" dataKey="protein" stroke="#FFFFFF" strokeWidth={2.5} dot={{ r: 3, fill: '#FF3030' }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 12. PROFILE & SETTINGS TAB (GOALS + BODY PROFILE + DATA EXPORT + ACCOUNT)
// ============================================================================
function ProfileTab({ user, profile, metabolics, goals, saveProfile, handleLogout, allData, showToast }: any) {
  const [bodyForm, setBodyForm] = useState({
    fullName: profile.fullName || '',
    age: String(profile.age || 25),
    gender: profile.gender || 'male',
    heightCm: String(profile.heightCm || 175),
    currentWeight: String(profile.currentWeight || 70),
    targetWeight: String(profile.targetWeight || 75),
    fitnessGoal: profile.fitnessGoal || 'muscle_building',
    activityLevel: profile.activityLevel || 'moderate',
  });

  const [goalForm, setGoalForm] = useState<Record<string, string>>({
    customCalories: String(goals.calories),
    customProtein: String(goals.protein),
    customCarbs: String(goals.carbs),
    customFat: String(goals.fat),
    dailyStepGoal: String(goals.steps),
    dailyWaterGoalMl: String(goals.waterMl),
  });

  const exportPersonalData = () => {
    const blob = new Blob([JSON.stringify(allData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex-iron-data-${getTodayStr()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Personal fitness data exported as JSON.');
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
        <div className="p-3 rounded-xl bg-[#202024]">
          <p className="text-[10px] font-bold uppercase text-[#A0A0A5]">BMI</p>
          <p className="text-lg font-black">
            {metabolics.bmi} <span className="text-xs text-[#FF3030]">({metabolics.bmiCategory})</span>
          </p>
        </div>
        <div className="p-3 rounded-xl bg-[#202024]">
          <p className="text-[10px] font-bold uppercase text-[#A0A0A5]">BMR</p>
          <p className="text-lg font-black">{metabolics.bmr} kcal</p>
        </div>
        <div className="p-3 rounded-xl bg-[#202024]">
          <p className="text-[10px] font-bold uppercase text-[#A0A0A5]">TDEE</p>
          <p className="text-lg font-black">{metabolics.tdee} kcal</p>
        </div>
        <div className="p-3 rounded-xl bg-[#202024]">
          <p className="text-[10px] font-bold uppercase text-[#A0A0A5]">Account</p>
          <p className="text-xs font-semibold text-white truncate mt-1">{user.email || 'Active Vault'}</p>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveProfile({
            ...bodyForm,
            age: Number(bodyForm.age),
            heightCm: Number(bodyForm.heightCm),
            currentWeight: Number(bodyForm.currentWeight),
            targetWeight: Number(bodyForm.targetWeight),
          });
        }}
        className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 sm:p-6 space-y-4"
      >
        <h3 className="text-xs font-bold uppercase tracking-wider">Edit Body Profile</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="sm:col-span-2">
            <label className="text-[11px] font-semibold uppercase text-[#A0A0A5]">Full Name</label>
            <input
              type="text"
              value={bodyForm.fullName}
              onChange={(e) => setBodyForm({ ...bodyForm, fullName: e.target.value })}
              className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold uppercase text-[#A0A0A5]">Age</label>
            <input
              type="number"
              value={bodyForm.age}
              onChange={(e) => setBodyForm({ ...bodyForm, age: e.target.value })}
              className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold uppercase text-[#A0A0A5]">Height (cm)</label>
            <input
              type="number"
              value={bodyForm.heightCm}
              onChange={(e) => setBodyForm({ ...bodyForm, heightCm: e.target.value })}
              className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold uppercase text-[#A0A0A5]">Current Weight (kg)</label>
            <input
              type="number"
              step="0.1"
              value={bodyForm.currentWeight}
              onChange={(e) => setBodyForm({ ...bodyForm, currentWeight: e.target.value })}
              className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold uppercase text-[#A0A0A5]">Target Weight (kg)</label>
            <input
              type="number"
              step="0.1"
              value={bodyForm.targetWeight}
              onChange={(e) => setBodyForm({ ...bodyForm, targetWeight: e.target.value })}
              className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] font-semibold uppercase text-[#A0A0A5]">Fitness Goal</label>
            <select
              value={bodyForm.fitnessGoal}
              onChange={(e) => setBodyForm({ ...bodyForm, fitnessGoal: e.target.value })}
              className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
            >
              {FITNESS_GOALS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-semibold uppercase text-[#A0A0A5]">Activity Level</label>
            <select
              value={bodyForm.activityLevel}
              onChange={(e) => setBodyForm({ ...bodyForm, activityLevel: e.target.value })}
              className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2.5 text-sm outline-none"
            >
              {ACTIVITY_LEVELS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-xs font-bold text-white transition">
          Update Body Profile
        </button>
      </form>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveProfile({
            customCalories: Number(goalForm.customCalories),
            customProtein: Number(goalForm.customProtein),
            customCarbs: Number(goalForm.customCarbs),
            customFat: Number(goalForm.customFat),
            dailyStepGoal: Number(goalForm.dailyStepGoal),
            dailyWaterGoalMl: Number(goalForm.dailyWaterGoalMl),
          });
        }}
        className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 sm:p-6 space-y-4"
      >
        <h3 className="text-xs font-bold uppercase tracking-wider">Personalized Daily Goals</h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {[
            { key: 'customCalories', label: 'Calories (kcal)' },
            { key: 'customProtein', label: 'Protein (g)' },
            { key: 'customCarbs', label: 'Carbs (g)' },
            { key: 'customFat', label: 'Fat (g)' },
            { key: 'dailyStepGoal', label: 'Daily Steps' },
            { key: 'dailyWaterGoalMl', label: 'Water Goal (ml)' },
          ].map((item) => (
            <div key={item.key}>
              <label className="text-[11px] font-semibold uppercase text-[#A0A0A5]">{item.label}</label>
              <input
                type="number"
                value={goalForm[item.key]}
                onChange={(e) => setGoalForm({ ...goalForm, [item.key]: e.target.value })}
                className="w-full mt-1 bg-[#202024] border border-[#303036] rounded-xl px-3 py-2 text-sm outline-none"
              />
            </div>
          ))}
        </div>
        <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#202024] hover:bg-[#303036] border border-[#303036] text-xs font-bold text-white transition">
          Save Custom Goals
        </button>
      </form>

      <div className="bg-[#151518] border border-[#303036]/80 rounded-2xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-xs font-bold uppercase tracking-wider">Data &amp; Account Security</h3>
          <p className="text-xs text-[#A0A0A5]">
            Your cloud records are permanently preserved. Signing out never deletes your history.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={exportPersonalData}
            className="px-4 py-2.5 rounded-xl bg-[#202024] hover:bg-[#303036] border border-[#303036] text-xs font-bold flex items-center gap-2 transition"
          >
            <Download className="w-4 h-4 text-[#FF3030]" /> Export JSON
          </button>
          <button
            onClick={handleLogout}
            className="px-4 py-2.5 rounded-xl bg-[#FF3030] hover:bg-[#E52323] text-xs font-bold text-white flex items-center gap-2 transition"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 13. MAIN APPLICATION SHELL (STATE, SYNC ENGINE & RESPONSIVE NAVIGATION)
// ============================================================================
export default function App() {
  const [user, setUser] = useState<any>(() => {
    try {
      const saved = localStorage.getItem(PERSISTED_USER_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [authReady, setAuthReady] = useState(!auth);
  const [activeTab, setActiveTab] = useState('home');
  const [selectedDate, setSelectedDate] = useState(getTodayStr());
  const [toast, setToast] = useState<any>(null);
  const [showLogoutModal, setShowLogoutModal] = useState(false);

  const [profile, setProfile] = useState<any>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [foodLogs, setFoodLogs] = useState<any[]>([]);
  const [weightLogs, setWeightLogs] = useState<any[]>([]);
  const [measurements, setMeasurements] = useState<any[]>([]);
  const [waterLogs, setWaterLogs] = useState<any[]>([]);
  const [stepLogs, setStepLogs] = useState<any[]>([]);
  const [walkingSessions, setWalkingSessions] = useState<any[]>([]);
  const [favorites, setFavorites] = useState<any[]>([]);

  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const showToast = useCallback((message: string, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, (fbUser: any) => {
      if (fbUser) {
        const u = { uid: fbUser.uid, email: fbUser.email || 'athlete@apexiron.app' };
        setUser(u);
        try {
          localStorage.setItem(PERSISTED_USER_KEY, JSON.stringify(u));
        } catch {
          // Ignore
        }
      } else if (navigator.onLine) {
        setUser((prev: any) => (prev?.isLocalVault ? prev : null));
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user?.uid) {
      setProfile(null);
      setProfileLoaded(false);
      return;
    }
    let active = true;
    (async () => {
      const cached = await idbGetUserState(user.uid);
      if (active && cached) {
        if (cached.profile) setProfile(cached.profile);
        if (cached.foodLogs) setFoodLogs(cached.foodLogs);
        if (cached.weightLogs) setWeightLogs(cached.weightLogs);
        if (cached.measurements) setMeasurements(cached.measurements);
        if (cached.waterLogs) setWaterLogs(cached.waterLogs);
        if (cached.stepLogs) setStepLogs(cached.stepLogs);
        if (cached.walkingSessions) setWalkingSessions(cached.walkingSessions);
        if (cached.favorites) setFavorites(cached.favorites);
      }
      const q = await idbGetQueueForUser(user.uid);
      if (active) {
        setPendingCount(q.length);
        setProfileLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid || !profileLoaded) return;
    idbSaveUserState(user.uid, {
      profile,
      foodLogs,
      weightLogs,
      measurements,
      waterLogs,
      stepLogs,
      walkingSessions,
      favorites,
    });
  }, [
    user?.uid,
    profileLoaded,
    profile,
    foodLogs,
    weightLogs,
    measurements,
    waterLogs,
    stepLogs,
    walkingSessions,
    favorites,
  ]);

  useEffect(() => {
    if (!db || !user?.uid || user.isLocalVault) return;
    const uid = user.uid;
    const unsubs: Array<() => void> = [];

    const profileRef = doc(db, 'artifacts', appId, 'users', uid, 'profile', 'main');
    unsubs.push(
      onSnapshot(
        profileRef,
        (snap) => {
          if (snap.exists()) setProfile(snap.data());
          setProfileLoaded(true);
        },
        () => setProfileLoaded(true)
      )
    );

    const bindCol = (colName: string, setter: any) => {
      const colRef = collection(db, 'artifacts', appId, 'users', uid, colName);
      unsubs.push(
        onSnapshot(
          colRef,
          (snap) => {
            const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            setter(list);
          },
          () => {}
        )
      );
    };

    bindCol('food_logs', setFoodLogs);
    bindCol('weight_logs', setWeightLogs);
    bindCol('body_measurements', setMeasurements);
    bindCol('water_logs', setWaterLogs);
    bindCol('step_logs', setStepLogs);
    bindCol('walking_sessions', setWalkingSessions);
    bindCol('favorite_foods', setFavorites);

    return () => unsubs.forEach((u) => u());
  }, [user?.uid, user?.isLocalVault]);

  const flushSyncQueue = useCallback(async () => {
    if (!user?.uid || !isOnline || !db || user.isLocalVault) return;
    const queue = await idbGetQueueForUser(user.uid);
    if (queue.length === 0) {
      setPendingCount(0);
      return;
    }

    setIsSyncing(true);
    for (const op of queue) {
      try {
        const ref = doc(db, 'artifacts', appId, 'users', user.uid, op.col, op.docId);
        if (op.type === 'delete') {
          await deleteDoc(ref);
        } else {
          const existing = await getDoc(ref);
          const remoteTs = existing.exists() ? existing.data()?.updatedAt || 0 : 0;
          if (!existing.exists() || (op.data?.updatedAt || 0) >= remoteTs) {
            await setDoc(ref, op.data, { merge: true });
          }
        }
        await idbRemoveQueueOp(op.id);
      } catch {
        break;
      }
    }
    const remaining = await idbGetQueueForUser(user.uid);
    setPendingCount(remaining.length);
    setIsSyncing(false);
    if (remaining.length === 0) {
      showToast('Offline changes synced to cloud.');
    }
  }, [user?.uid, user?.isLocalVault, isOnline, showToast]);

  useEffect(() => {
    if (isOnline) flushSyncQueue();
  }, [isOnline, flushSyncQueue]);

  const persistRecord = async (col: string, docId: string, data: any) => {
    if (!user?.uid) return;
    const stamped = { ...data, id: docId, updatedAt: Date.now() };
    if (!db || user.isLocalVault) return;

    if (!isOnline) {
      await idbEnqueueOp({
        id: `${col}_${docId}`,
        uid: user.uid,
        type: 'set',
        col,
        docId,
        data: stamped,
        timestamp: Date.now(),
      });
      const q = await idbGetQueueForUser(user.uid);
      setPendingCount(q.length);
      return;
    }

    try {
      const ref = doc(db, 'artifacts', appId, 'users', user.uid, col, docId);
      await setDoc(ref, stamped, { merge: true });
    } catch {
      await idbEnqueueOp({
        id: `${col}_${docId}`,
        uid: user.uid,
        type: 'set',
        col,
        docId,
        data: stamped,
        timestamp: Date.now(),
      });
      const q = await idbGetQueueForUser(user.uid);
      setPendingCount(q.length);
    }
  };

  const removeRecord = async (col: string, docId: string) => {
    if (!user?.uid || !db || user.isLocalVault) return;

    if (!isOnline) {
      await idbEnqueueOp({
        id: `${col}_${docId}`,
        uid: user.uid,
        type: 'delete',
        col,
        docId,
        timestamp: Date.now(),
      });
      const q = await idbGetQueueForUser(user.uid);
      setPendingCount(q.length);
      return;
    }

    try {
      const ref = doc(db, 'artifacts', appId, 'users', user.uid, col, docId);
      await deleteDoc(ref);
    } catch {
      await idbEnqueueOp({
        id: `${col}_${docId}`,
        uid: user.uid,
        type: 'delete',
        col,
        docId,
        timestamp: Date.now(),
      });
      const q = await idbGetQueueForUser(user.uid);
      setPendingCount(q.length);
    }
  };

  const saveProfile = async (updates: any) => {
    const next = { ...(profile || {}), ...updates, updatedAt: Date.now() };
    setProfile(next);
    await persistRecord('profile', 'main', next);
    if (!weightLogs.length && next.currentWeight) {
      const initialW = {
        id: `weight_init_${getTodayStr()}`,
        date: getTodayStr(),
        weight: Number(next.currentWeight),
        createdAt: Date.now(),
      };
      setWeightLogs([initialW]);
      await persistRecord('weight_logs', initialW.id, initialW);
    }
    showToast('Body profile saved.');
  };

  const saveFood = async (entry: any) => {
    setFoodLogs((prev) => {
      const exists = prev.some((f) => f.id === entry.id);
      return exists ? prev.map((f) => (f.id === entry.id ? entry : f)) : [...prev, entry];
    });
    await persistRecord('food_logs', entry.id, entry);
    showToast(`Saved ${entry.name} to ${entry.meal}.`);
  };

  const deleteFood = async (id: string) => {
    setFoodLogs((prev) => prev.filter((f) => f.id !== id));
    await removeRecord('food_logs', id);
    showToast('Food entry removed.');
  };

  const toggleFavorite = async (item: any) => {
    const existing = favorites.find((f) => f.name === item.name);
    if (existing) {
      setFavorites((prev) => prev.filter((f) => f.name !== item.name));
      await removeRecord('favorite_foods', existing.id || item.id);
    } else {
      const fav = { ...item, id: item.id || generateId('fav') };
      setFavorites((prev) => [...prev, fav]);
      await persistRecord('favorite_foods', fav.id, fav);
      showToast(`Added ${item.name} to favorites.`);
    }
  };

  const saveWeight = async (entry: any) => {
    setWeightLogs((prev) => [...prev.filter((w) => w.id !== entry.id), entry]);
    await persistRecord('weight_logs', entry.id, entry);
    if (profile) {
      const updatedProfile = { ...profile, currentWeight: entry.weight, updatedAt: Date.now() };
      setProfile(updatedProfile);
      await persistRecord('profile', 'main', updatedProfile);
    }
    showToast(`Weight logged: ${entry.weight} kg.`);
  };

  const deleteWeight = async (id: string) => {
    setWeightLogs((prev) => prev.filter((w) => w.id !== id));
    await removeRecord('weight_logs', id);
    showToast('Weight entry deleted.');
  };

  const saveMeasurement = async (entry: any) => {
    setMeasurements((prev) => [...prev, entry]);
    await persistRecord('body_measurements', entry.id, entry);
    showToast('Body measurements saved.');
  };

  const deleteMeasurement = async (id: string) => {
    setMeasurements((prev) => prev.filter((m) => m.id !== id));
    await removeRecord('body_measurements', id);
    showToast('Measurement removed.');
  };

  const addWater = async (amountMl: number) => {
    const entry = { id: generateId('water'), date: selectedDate, amountMl, createdAt: Date.now() };
    setWaterLogs((prev) => [...prev, entry]);
    await persistRecord('water_logs', entry.id, entry);
    showToast(`+${amountMl} ml water logged.`);
  };

  const deleteWater = async (id: string) => {
    setWaterLogs((prev) => prev.filter((w) => w.id !== id));
    await removeRecord('water_logs', id);
  };

  const addManualSteps = async (steps: number) => {
    const entry = { id: generateId('step'), date: selectedDate, steps, createdAt: Date.now() };
    setStepLogs((prev) => [...prev, entry]);
    await persistRecord('step_logs', entry.id, entry);
    showToast(`+${steps.toLocaleString()} steps added.`);
  };

  const deleteStepLog = async (id: string) => {
    setStepLogs((prev) => prev.filter((s) => s.id !== id));
    await removeRecord('step_logs', id);
  };

  const saveWalkingSession = async (session: any) => {
    setWalkingSessions((prev) => {
      if (prev.some((s) => s.id === session.id)) return prev;
      return [...prev, session];
    });
    await persistRecord('walking_sessions', session.id, session);
    showToast(`Walking session saved (${session.steps.toLocaleString()} steps).`);
  };

  const deleteWalkingSession = async (id: string) => {
    setWalkingSessions((prev) => prev.filter((s) => s.id !== id));
    await removeRecord('walking_sessions', id);
  };

  const executeLogout = async () => {
    const uid = user?.uid;
    setShowLogoutModal(false);
    try {
      if (auth && !user?.isLocalVault) await signOut(auth);
    } catch {
      // Ignore
    }
    if (uid && !user?.isLocalVault) {
      await idbClearUserCache(uid);
    }
    try {
      localStorage.removeItem(PERSISTED_USER_KEY);
    } catch {
      // Ignore
    }
    setUser(null);
    setProfile(null);
    setFoodLogs([]);
    setWeightLogs([]);
    setMeasurements([]);
    setWaterLogs([]);
    setStepLogs([]);
    setWalkingSessions([]);
    setFavorites([]);
    setPendingCount(0);
    showToast('Signed out safely. Cloud records remain preserved.');
  };

  const metabolics = useMemo(() => calculateMetabolics(profile || {}), [profile]);

  const goals = useMemo(
    () => ({
      calories: Number(profile?.customCalories) || metabolics.dailyCalories,
      protein: Number(profile?.customProtein) || metabolics.protein,
      carbs: Number(profile?.customCarbs) || metabolics.carbs,
      fat: Number(profile?.customFat) || metabolics.fat,
      fiber: metabolics.fiber,
      steps: Number(profile?.dailyStepGoal) || 8000,
      waterMl: Number(profile?.dailyWaterGoalMl) || 3000,
    }),
    [profile, metabolics]
  );

  const dayFoods = useMemo(() => foodLogs.filter((f) => f.date === selectedDate), [foodLogs, selectedDate]);

  const dayNutrition = useMemo(
    () =>
      dayFoods.reduce(
        (acc, f) => ({
          calories: acc.calories + (Number(f.calories) || 0),
          protein: acc.protein + (Number(f.protein) || 0),
          carbs: acc.carbs + (Number(f.carbs) || 0),
          fat: acc.fat + (Number(f.fat) || 0),
          fiber: acc.fiber + (Number(f.fiber) || 0),
        }),
        { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }
      ),
    [dayFoods]
  );

  const daySteps = useMemo(() => {
    const manual = stepLogs.filter((s) => s.date === selectedDate).reduce((sum, s) => sum + (Number(s.steps) || 0), 0);
    const sessions = walkingSessions
      .filter((s) => s.date === selectedDate)
      .reduce((sum, s) => sum + (Number(s.steps) || 0), 0);
    return manual + sessions;
  }, [stepLogs, walkingSessions, selectedDate]);

  const dayWaterMl = useMemo(
    () => waterLogs.filter((w) => w.date === selectedDate).reduce((sum, w) => sum + (Number(w.amountMl) || 0), 0),
    [waterLogs, selectedDate]
  );

  const sortedWeights = useMemo(
    () => [...weightLogs].sort((a, b) => (a.date || '').localeCompare(b.date || '')),
    [weightLogs]
  );

  const startingWeight = sortedWeights.length ? Number(sortedWeights[0].weight) : Number(profile?.currentWeight) || 0;
  const currentWeight = sortedWeights.length
    ? Number(sortedWeights[sortedWeights.length - 1].weight)
    : Number(profile?.currentWeight) || 0;
  const targetWeight = Number(profile?.targetWeight) || currentWeight;
  const weightDelta = Number((currentWeight - startingWeight).toFixed(1));

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B0B0D] text-white flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 rounded-full border-2 border-[#303036] border-t-[#FF3030] animate-spin" />
          <p className="text-xs font-semibold text-[#A0A0A5]">Loading APEX IRON...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {toast && <ToastBanner toast={toast} />}
        <AuthScreen
          onGuestLogin={(u: any) => {
            setUser(u);
            try {
              localStorage.setItem(PERSISTED_USER_KEY, JSON.stringify(u));
            } catch {
              // Ignore
            }
          }}
          showToast={showToast}
        />
      </>
    );
  }

  if (profileLoaded && !profile?.fullName) {
    return (
      <>
        {toast && <ToastBanner toast={toast} />}
        {showLogoutModal && (
          <LogoutConfirmModal
            pendingCount={pendingCount}
            isOnline={isOnline}
            onSyncAndLogout={async () => {
              await flushSyncQueue();
              await executeLogout();
            }}
            onConfirm={executeLogout}
            onCancel={() => setShowLogoutModal(false)}
          />
        )}
        <BodyProfileOnboarding onSave={saveProfile} handleLogout={() => setShowLogoutModal(true)} />
      </>
    );
  }

  const navItems = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'nutrition', label: 'Nutrition', icon: Utensils },
    { id: 'activity', label: 'Activity', icon: Footprints },
    { id: 'progress', label: 'Progress', icon: BarChart3 },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-white flex flex-col md:flex-row">
      {toast && <ToastBanner toast={toast} />}

      {showLogoutModal && (
        <LogoutConfirmModal
          pendingCount={pendingCount}
          isOnline={isOnline}
          onSyncAndLogout={async () => {
            await flushSyncQueue();
            await executeLogout();
          }}
          onConfirm={executeLogout}
          onCancel={() => setShowLogoutModal(false)}
        />
      )}

      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-[#151518] border-r border-[#303036]/80 p-5 justify-between">
        <div className="space-y-8">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#FF3030] flex items-center justify-center shrink-0">
              <Dumbbell className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-black tracking-tight leading-none">APEX IRON</h1>
              <p className="text-[11px] text-[#A0A0A5] mt-0.5">Fitness &amp; Nutrition</p>
            </div>
          </div>

          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-colors ${
                    active
                      ? 'bg-[#FF3030] text-white'
                      : 'text-[#A0A0A5] hover:bg-[#202024] hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 pt-4 border-t border-[#303036]/70">
          <SyncStatusBadge
            isOnline={isOnline}
            isSyncing={isSyncing}
            pendingCount={pendingCount}
            onRetry={flushSyncQueue}
          />
          <button
            onClick={() => setShowLogoutModal(true)}
            className="w-full flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#202024] hover:bg-[#303036] text-xs font-semibold text-[#A0A0A5] hover:text-white transition"
          >
            <LogOut className="w-4 h-4 text-[#FF3030]" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      <div className="flex-1 md:pl-64 flex flex-col min-h-screen pb-20 md:pb-8">
        <header className="sticky top-0 z-30 bg-[#0B0B0D]/90 backdrop-blur-md border-b border-[#303036]/60 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 md:hidden">
            <div className="w-8 h-8 rounded-lg bg-[#FF3030] flex items-center justify-center">
              <Dumbbell className="w-4 h-4 text-white" />
            </div>
            <span className="font-black text-sm tracking-tight">APEX IRON</span>
          </div>

          <div className="flex items-center gap-2 bg-[#151518] border border-[#303036]/80 rounded-xl px-2 py-1">
            <button
              onClick={() => setSelectedDate((d) => shiftDateStr(d, -1))}
              className="p-1.5 rounded-lg hover:bg-[#202024] text-[#A0A0A5] hover:text-white transition"
              aria-label="Previous day"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-bold px-2 min-w-[92px] text-center">
              {selectedDate === getTodayStr() ? 'Today' : formatShortDate(selectedDate)}
            </span>
            <button
              onClick={() => setSelectedDate((d) => shiftDateStr(d, 1))}
              disabled={selectedDate >= getTodayStr()}
              className="p-1.5 rounded-lg hover:bg-[#202024] text-[#A0A0A5] hover:text-white disabled:opacity-30 transition"
              aria-label="Next day"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="md:hidden">
            <SyncStatusBadge
              isOnline={isOnline}
              isSyncing={isSyncing}
              pendingCount={pendingCount}
              onRetry={flushSyncQueue}
            />
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-6">
          {activeTab === 'home' && profile && (
            <DashboardTab
              profile={profile}
              goals={goals}
              dayNutrition={dayNutrition}
              daySteps={daySteps}
              dayWaterMl={dayWaterMl}
              startingWeight={startingWeight}
              currentWeight={currentWeight}
              targetWeight={targetWeight}
              weightDelta={weightDelta}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'nutrition' && profile && (
            <NutritionTab
              selectedDate={selectedDate}
              dayFoods={dayFoods}
              dayNutrition={dayNutrition}
              goals={goals}
              fitnessGoal={profile.fitnessGoal}
              favorites={favorites}
              onToggleFavorite={toggleFavorite}
              onSaveFood={saveFood}
              onDeleteFood={deleteFood}
              showToast={showToast}
            />
          )}

          {activeTab === 'activity' && profile && (
            <ActivityTab
              selectedDate={selectedDate}
              profile={profile}
              goals={goals}
              daySteps={daySteps}
              stepLogs={stepLogs}
              walkingSessions={walkingSessions}
              dayWaterMl={dayWaterMl}
              waterLogs={waterLogs}
              onAddManualSteps={addManualSteps}
              onDeleteStepLog={deleteStepLog}
              onSaveWalkingSession={saveWalkingSession}
              onDeleteWalkingSession={deleteWalkingSession}
              onAddWater={addWater}
              onDeleteWater={deleteWater}
              showToast={showToast}
            />
          )}

          {activeTab === 'progress' && profile && (
            <ProgressTab
              selectedDate={selectedDate}
              profile={profile}
              sortedWeights={sortedWeights}
              startingWeight={startingWeight}
              currentWeight={currentWeight}
              targetWeight={targetWeight}
              weightDelta={weightDelta}
              measurements={measurements}
              foodLogs={foodLogs}
              onSaveWeight={saveWeight}
              onDeleteWeight={deleteWeight}
              onSaveMeasurement={saveMeasurement}
              onDeleteMeasurement={deleteMeasurement}
            />
          )}

          {activeTab === 'profile' && profile && (
            <ProfileTab
              user={user}
              profile={profile}
              metabolics={metabolics}
              goals={goals}
              saveProfile={saveProfile}
              handleLogout={() => setShowLogoutModal(true)}
              allData={{
                profile,
                foodLogs,
                weightLogs,
                measurements,
                waterLogs,
                stepLogs,
                walkingSessions,
                favorites,
              }}
              showToast={showToast}
            />
          )}
        </main>
      </div>

      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#151518]/95 backdrop-blur-md border-t border-[#303036] px-2 py-2 flex items-center justify-around">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-semibold transition ${
                active ? 'text-[#FF3030]' : 'text-[#A0A0A5]'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
  

