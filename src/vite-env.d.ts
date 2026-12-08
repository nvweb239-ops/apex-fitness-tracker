/// <reference types="vite/client" />

declare const __app_id: string | undefined;
declare const __firebase_config: string | Record<string, unknown> | undefined;
declare const __initial_auth_token: string | undefined;

interface DeviceMotionEventiOS extends DeviceMotionEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}
  
