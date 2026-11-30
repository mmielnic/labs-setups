import { CoralogixRum } from '@coralogix/browser';

const env = import.meta.env;

// A/B variant is picked once per browser tab and sent as a label on every event,
// so funnels and actions can be split by variant in Product Analytics.
function abVariant() {
  try {
    let v = sessionStorage.getItem('ab_variant');
    if (!v) {
      v = Math.random() < 0.5 ? 'A' : 'B';
      sessionStorage.setItem('ab_variant', v);
    }
    return v;
  } catch {
    return 'A';
  }
}

export const variant = abVariant();

export function initRum() {
  if (!env.VITE_CX_RUM_KEY || env.VITE_CX_RUM_KEY.includes('REPLACE_ME')) {
    console.warn('[RUM] VITE_CX_RUM_KEY is not set: copy .env.example to .env and add your RUM key.');
    return;
  }

  // Keep only letters, digits, - and _ (a pasted URL can drag in a trailing "." or ")").
  const rawSource = new URLSearchParams(window.location.search).get('utm_source') || 'direct';
  const source = rawSource.replace(/[^\w-]/g, '') || 'direct';

  CoralogixRum.init({
    public_key: env.VITE_CX_RUM_KEY,
    coralogixDomain: env.VITE_CX_DOMAIN || 'US2',
    application: env.VITE_CX_APPLICATION || 'rum-analytics-demo',
    environment: env.VITE_CX_ENVIRONMENT || 'aws-eks-lab',
    version: env.VITE_APP_VERSION || '1.0.0',
    labels: { ab_variant: variant, traffic_source: source },

    // SPA route changes become views with their own web vitals (Chrome 151+).
    trackSoftNavigations: true,

    traceParentInHeader: { enabled: true },

    // Group dynamic routes so Product Analytics sees one page per route, not per id.
    urlBlueprinters: {
      pageUrlBlueprinters: [
        (url) => url.replace(/\/product\/[^/?#]+/, '/product/{sku}').replace(/\/done\/[^/?#]+/, '/done/{order_id}'),
      ],
      networkUrlBlueprinters: [(url) => url.replace(/\/api\/products\/[^/?#]+/, '/api/products/{sku}')],
    },

    sessionConfig: { sessionSampleRate: 100, keepSessionAfterReload: true },
    sessionRecordingConfig: {
      enable: true,
      autoStartSessionRecording: true,
      recordConsoleEvents: true,
      sessionRecordingSampleRate: 100,
    },
    // Card fields carry class "cx-mask" and are masked in replay.
    maskClass: 'cx-mask',
  });
}

// Called on login: every later event in the session carries this user.
export function identify(user) {
  if (!CoralogixRum.isInited) return;
  CoralogixRum.setUserContext({
    user_id: user.id,
    user_name: user.name,
    user_email: user.email,
    account_id: user.accountId,
    account_name: user.accountName,
    user_metadata: { plan: user.plan, ab_variant: variant },
  });
}

// Called on logout: the next user gets a fresh session instead of sharing this one.
// The SDK keeps the last user context across createNewSession(), so clear it first;
// otherwise the new session starts as the previous user until the next login.
export function newSession() {
  if (!CoralogixRum.isInited) return;
  CoralogixRum.setUserContext({ user_id: '', user_name: '' });
  CoralogixRum.createNewSession();
}

export function reportError(err, data) {
  if (CoralogixRum.isInited) CoralogixRum.captureError(err, data);
}

// Funnel milestones as RUM logs, alongside the click actions.
// Useful for steps that are not a single click (e.g. "purchase completed").
export function trackStep(step, data = {}) {
  if (!CoralogixRum.isInited) return;
  CoralogixRum.info(`funnel:${step}`, { step, ...data }, { funnel_step: step });
}

export function startCheckoutTimer(labels) {
  if (CoralogixRum.isInited) CoralogixRum.startTimeMeasure('checkout_duration', labels);
}

export function endCheckoutTimer() {
  if (CoralogixRum.isInited) CoralogixRum.endTimeMeasure('checkout_duration');
}

export function sendMeasurement(name, value) {
  if (CoralogixRum.isInited) CoralogixRum.sendCustomMeasurement(name, value);
}

// Props for a clickable element that Product Analytics should list as a named action.
// data-cx-action-name names the action; data-cx-action-payload adds JSON (SDK >= 4.7).
export function action(name, payload) {
  const props = { 'data-cx-action-name': name };
  if (payload) props['data-cx-action-payload'] = JSON.stringify(payload);
  return props;
}
