import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Check, RefreshCw, Send, Smartphone, Trash2 } from 'lucide-react';
import { useApp } from '@/src/context/AppContext';
import {
  pushNotifications,
  type BrowserPushStatusSnapshot,
} from '@/src/services/pushNotifications';

function formatPermissionLabel(permission: string): string {
  if (permission === 'granted') return 'Granted';
  if (permission === 'denied') return 'Blocked by browser';
  if (permission === 'default') return 'Not requested yet';
  return 'Unsupported';
}

export const PushNotificationSettingsCard: React.FC = () => {
  const { user, setAuthOpen, showToast } = useApp();
  const [status, setStatus] = useState<BrowserPushStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<'enable' | 'disable' | 'test' | string | null>(null);

  const userId = user?.id ?? null;

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await pushNotifications.getStatusSnapshot(userId);
      setStatus(snap);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void refreshStatus();
    return pushNotifications.subscribeChange(() => {
      void refreshStatus();
    });
  }, [refreshStatus]);

  const handleEnable = async () => {
    if (!userId) {
      setAuthOpen(true);
      return;
    }
    setBusyAction('enable');
    try {
      await pushNotifications.enableForCurrentBrowser(userId);
      showToast('Browser notifications enabled for this device');
      await refreshStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not enable browser notifications', 'error');
      await refreshStatus();
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisable = async () => {
    if (!userId) return;
    setBusyAction('disable');
    try {
      await pushNotifications.disableForCurrentBrowser(userId);
      showToast('Browser notifications disabled for this device');
      await refreshStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not disable browser notifications', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTest = async () => {
    if (!userId) {
      setAuthOpen(true);
      return;
    }
    setBusyAction('test');
    try {
      const res = await pushNotifications.sendTestNotification(userId);
      showToast(res.message, res.success ? 'info' : 'error');
      await refreshStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Test notification failed', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveDevice = async (subscriptionId: string) => {
    if (!userId) return;
    setBusyAction(`remove:${subscriptionId}`);
    try {
      await pushNotifications.removeDeviceById(userId, subscriptionId);
      showToast('Registered device removed');
      await refreshStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove device', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const caps = status?.capabilities;
  const serverReady = Boolean(status?.serverConfig?.enabled);
  const isRegisteredHere = Boolean(status?.thisDeviceRegistered);

  const statusDotColor = !userId
    ? 'rgba(128, 128, 140, 0.45)'
    : isRegisteredHere && serverReady && caps?.permission === 'granted'
      ? '#22c55e'
      : caps?.permission === 'denied' || (caps && !caps.supported)
        ? '#ef4444'
        : '#eab308';

  const statusHeadline = !userId
    ? 'Sign in required for background episode alerts'
    : !caps?.supported
      ? caps?.iosNeedsHomeScreenInstall
        ? 'Home Screen Web App required on iOS'
        : 'Browser Web Push unsupported on this environment'
      : caps.permission === 'denied'
        ? 'Notifications blocked in browser settings'
        : status?.serverConfigError
          ? 'Could not reach notification server'
          : !serverReady
            ? 'Server Web Push not configured yet'
            : isRegisteredHere
              ? 'Active · Receiving episode alerts on this device'
              : 'Ready · Enable to receive background episode alerts';

  return (
    <div className="settings-card settings-card--stack" style={{ gap: 14 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 14.5, fontWeight: 650 }}>Browser Push Notifications</span>
          <button
            type="button"
            className="watch-pill"
            onClick={() => void refreshStatus()}
            disabled={loading || busyAction !== null}
            title="Refresh notification status"
            style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
          >
            <RefreshCw size={12} />
            <span>{loading ? 'Checking...' : 'Refresh'}</span>
          </button>
        </div>
        <p style={{ margin: 0, fontSize: 13, color: 'rgb(var(--c-text2))', lineHeight: 1.5 }}>
          Get notified when new episodes of anime you follow air — even when 7Anime tabs are closed
          (when permitted by your browser and operating system).
        </p>
      </div>

      {/* Live Status Summary */}
      <div className="settings-status-box">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 240px' }}>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              flexShrink: 0,
              backgroundColor: statusDotColor,
              boxShadow: statusDotColor === '#22c55e' ? '0 0 10px rgba(34, 197, 94, 0.5)' : 'none',
            }}
          />
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, gap: 2 }}>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>{statusHeadline}</span>
            <span style={{ fontSize: 12, color: 'rgb(var(--c-text2))' }}>
              Permission: {caps ? formatPermissionLabel(caps.permission) : 'Checking...'} ·{' '}
              Registration:{' '}
              {!userId
                ? 'Signed out'
                : isRegisteredHere
                  ? 'Registered on this browser'
                  : 'Not registered'}
            </span>
          </div>
        </div>
      </div>

      {/* Platform / Permission / Config Guidance */}
      {!userId && (
        <div className="settings-guide-box">
          Sign in to bind browser notification devices to your followed anime alerts, then use the
          bell button on any anime page to follow new releases.
        </div>
      )}

      {userId && caps && !caps.supported && (
        <div className="settings-guide-box">
          {caps.iosNeedsHomeScreenInstall ? (
            <>
              <strong>iPhone / iPad setup required:</strong> Regular Safari browser tabs do not support
              Web Push. Tap <strong>Share</strong> and choose <strong>Add to Home Screen</strong>,
              then launch 7Anime from your Home Screen icon and return here to enable push alerts.
            </>
          ) : (
            caps.unsupportedReason ||
            'Web Push is unavailable in this browser. Try Chrome or Edge on Windows/Android.'
          )}
        </div>
      )}

      {userId && caps?.supported && caps.permission === 'denied' && (
        <div className="settings-guide-box">
          You previously blocked notifications for 7Anime. Open your browser site settings (lock or
          tune icon next to the address bar), set <strong>Notifications</strong> to{' '}
          <strong>Allow</strong>, then click Refresh above.
        </div>
      )}

      {userId && caps?.supported && caps.permission !== 'denied' && !serverReady && !loading && (
        <div className="settings-guide-box">
          {status?.serverConfigError ||
            status?.serverConfig?.unavailableReason ||
            'Background push is awaiting server VAPID / Supabase push table configuration.'}
        </div>
      )}

      {/* Primary Action Buttons */}
      <div className="settings-actions-row">
        {!userId ? (
          <button
            type="button"
            className="watch-pill"
            onClick={() => setAuthOpen(true)}
            style={{
              background: 'rgb(var(--c-accent, 178 156 224))',
              color: '#0e0d12',
              borderColor: 'transparent',
              fontWeight: 650,
            }}
          >
            <Bell size={14} />
            <span>Sign in to enable notifications</span>
          </button>
        ) : (
          <>
            {!isRegisteredHere ? (
              <button
                type="button"
                className="watch-pill"
                disabled={
                  loading ||
                  busyAction !== null ||
                  !caps?.supported ||
                  caps?.permission === 'denied' ||
                  !serverReady
                }
                onClick={() => void handleEnable()}
                style={{
                  background:
                    caps?.supported && caps?.permission !== 'denied' && serverReady
                      ? 'rgb(var(--c-accent, 178 156 224))'
                      : undefined,
                  color:
                    caps?.supported && caps?.permission !== 'denied' && serverReady
                      ? '#0e0d12'
                      : undefined,
                  borderColor: 'transparent',
                  fontWeight: 650,
                }}
              >
                <Bell size={14} />
                <span>
                  {busyAction === 'enable' ? 'Enabling...' : 'Enable browser notifications'}
                </span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="watch-pill"
                  disabled={loading || busyAction !== null || !serverReady}
                  onClick={() => void handleTest()}
                >
                  <Send size={14} />
                  <span>{busyAction === 'test' ? 'Sending...' : 'Send test notification'}</span>
                </button>
                <button
                  type="button"
                  className="watch-pill settings-danger-btn"
                  disabled={loading || busyAction !== null}
                  onClick={() => void handleDisable()}
                >
                  <BellOff size={14} />
                  <span>
                    {busyAction === 'disable' ? 'Disabling...' : 'Disable on this device'}
                  </span>
                </button>
              </>
            )}
          </>
        )}
      </div>

      {/* Registered Devices List */}
      {userId && status && status.registeredDevices.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'rgb(var(--c-text2))' }}>
            Registered notification devices ({status.registeredDevices.length})
          </span>
          {status.registeredDevices.map((device) => {
            const isThisBrowser =
              Boolean(status.currentEndpointFingerprint) &&
              device.endpointFingerprint === status.currentEndpointFingerprint;
            return (
              <div
                key={device.id}
                className="settings-status-box"
                style={{ padding: '10px 12px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 200px' }}>
                  <Smartphone size={15} style={{ flexShrink: 0, opacity: 0.78 }} />
                  <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, gap: 2 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      {device.deviceLabel || device.platform}
                      {isThisBrowser ? ' · This device' : ''}
                    </span>
                    <span style={{ fontSize: 11.5, color: 'rgb(var(--c-text2))' }}>
                      {device.enabled ? (
                        <span style={{ color: '#22c55e', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Check size={11} /> Active
                        </span>
                      ) : (
                        <span style={{ color: '#f87171' }}>Expired / Disabled</span>
                      )}{' '}
                      · {device.endpointHost}
                      {device.lastSuccessAt
                        ? ` · Last sent ${new Date(device.lastSuccessAt).toLocaleDateString()}`
                        : ''}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="watch-pill settings-danger-btn"
                  disabled={busyAction !== null}
                  onClick={() => void handleRemoveDevice(device.id)}
                  title="Remove device"
                  style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                >
                  <Trash2 size={12} />
                  <span>{busyAction === `remove:${device.id}` ? 'Removing...' : 'Remove'}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
