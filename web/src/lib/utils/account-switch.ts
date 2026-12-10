import { Route } from '#lib/route.ts';
import { browser } from '$app/env';

// All tabs share the cookies, so a tab left with the previous account would silently act as the new one
const channel = browser && 'BroadcastChannel' in globalThis ? new BroadcastChannel('immich-account-switch') : undefined;

// Everything loaded so far belongs to the previous account, so the app starts over
export const startOver = () => location.assign(Route.photos());

export const announceAccountSwitch = () => {
  channel?.postMessage('switched');
  startOver();
};

export const followAccountSwitches = () => channel?.addEventListener('message', startOver);
