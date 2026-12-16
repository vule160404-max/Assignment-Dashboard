import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  UserCredential,
  getAuth,
  signInWithPopup,
  signInWithRedirect,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// CRITICAL: Pass firestoreDatabaseId from firebase-applet-config.json
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : 'Database access error',
    operationType,
    path,
  };
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Purges any sensitive admin, writer, or client workspace caches from browser storage
 * so nothing remains inspectable via DevTools LocalStorage / SessionStorage.
 */
export function clearAllSensitiveBrowserStorage(): void {
  if (typeof window === 'undefined') return;
  const sensitiveKeys = [
    'assigntrack_portal_mode',
    'assigntrack_ai_writer_settings_v1',
    'assigntrack_ai_skill_library_v1',
    'assigntrack_ai_writer_sessions_v1',
    'assigntrack_ai_writer_sessions_v2',
    'assigntrack_ai_writer_active_session_v1',
    'assigntrack_ai_writer_active_v2',
    'assigntrack_ai_writer_left_tab_v1',
    'assigntrack_writer_context_cache_v1',
    'assigntrack_datalab_v1',
    'assigntrack_data_lab_project_v1',
    'assigntrack_gform_simulator_v1',
    'assigntrack_humanizer_sessions_v1',
    'assigntrack_humanizer_active_session_v1',
    'assigntrack_humanizer_checkpoints_v2',
    'assigntrack_hix_checkpoints_v1',
    'assigntrack_admin_active_tab_v1',
    'assigntrack_admin_tab_v1',
    'assigntrack_telegram_deadline_alerts_v1',
    'assigntrack_tg_deadline_sent_v1',
  ];
  const purgeStorage = (storage: Storage) => {
    for (const k of sensitiveKeys) {
      storage.removeItem(k);
    }
    const prefixedKeys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith('assigntrack_')) {
        prefixedKeys.push(key);
      }
    }
    for (const key of prefixedKeys) {
      storage.removeItem(key);
    }
  };
  try {
    purgeStorage(window.localStorage);
    purgeStorage(window.sessionStorage);
  } catch {
    // ignore storage restrictions
  }
  // Also purge sensitive Word Humanizer IndexedDB cache so client drafts do not persist post-logout
  try {
    if (typeof window.indexedDB !== 'undefined') {
      window.indexedDB.deleteDatabase('assigntrack_humanizer_idb_v1');
    }
  } catch {
    // ignore indexedDB restrictions
  }
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    const code = (error as { code?: string })?.code || '';
    // permission-denied means we DID reach Firestore server cleanly
    if (code === 'permission-denied') return true;
    console.warn('Firestore connection check failed:', error);
    return false;
  }
}

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

export async function signInWithGoogleWithFallback(): Promise<UserCredential | null> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    return await signInWithPopup(auth, provider);
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw err;
  }
}

export function mapFirebaseAuthError(error: unknown): {
  message: string;
  isProviderDisabled: boolean;
} {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';

  if (code === 'auth/operation-not-allowed') {
    return {
      message:
        'Phương thức đăng nhập này (Google hoặc Email/Mật khẩu) chưa được bật trên Firebase Console → Authentication → Sign-in method.',
      isProviderDisabled: true,
    };
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'domain hiện tại';
    return {
      message: `Tên miền "${host}" chưa được cấp phép trong Firebase Console → Authentication → Settings → Authorized domains.`,
      isProviderDisabled: true,
    };
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      message: 'Cửa sổ đăng nhập Google đã đóng trước khi hoàn tất. Vui lòng thử lại.',
      isProviderDisabled: false,
    };
  }
  if (code === 'auth/popup-blocked') {
    return {
      message: 'Trình duyệt đã chặn cửa sổ bật lên. Vui lòng cho phép popup hoặc thử lại.',
      isProviderDisabled: false,
    };
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return {
      message: 'Email này đã đăng ký bằng mật khẩu trước đó. Vui lòng đăng nhập bằng Email & Mật khẩu.',
      isProviderDisabled: false,
    };
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return {
      message: 'Email hoặc mật khẩu không chính xác. Vui lòng kiểm tra lại.',
      isProviderDisabled: false,
    };
  }
  if (code === 'auth/email-already-in-use') {
    return {
      message: 'Email này đã có tài khoản trên hệ thống. Vui lòng chuyển sang tab Đăng nhập.',
      isProviderDisabled: false,
    };
  }
  if (code === 'auth/weak-password') {
    return {
      message: 'Mật khẩu quá yếu (cần tối thiểu 6 ký tự).',
      isProviderDisabled: false,
    };
  }
  if (code === 'auth/invalid-email') {
    return {
      message: 'Địa chỉ email không đúng định dạng.',
      isProviderDisabled: false,
    };
  }
  if (code === 'auth/too-many-requests') {
    return {
      message: 'Thử quá nhiều lần liên tiếp. Vui lòng đợi ít phút rồi thử lại.',
      isProviderDisabled: false,
    };
  }
  return {
    message: error instanceof Error ? error.message : 'Xác thực thất bại. Vui lòng thử lại.',
    isProviderDisabled: false,
  };
}
