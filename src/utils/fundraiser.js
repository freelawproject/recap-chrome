// Opens the fundraising page in a new tab once, after the extension updates.
//
// To run a new campaign, change the values below. A new `id` shows the page
// again, once, to everyone who updates before `end` (the user's local time).
//
// The page opens right after the update. To avoid interrupting a call or a
// video, if a tab is playing sound at that moment it waits instead for the
// next time the user switches tabs while no tab is playing sound.
export const FUNDRAISER = {
  id: 'recap-2026',
  url: 'https://free.law/fundraiser/recap/',
  end: new Date(2027, 0, 1), // Midnight starting Jan 1: shows through Dec 31.
};

// Callback style, like the rest of RECAP: every browser supports callbacks,
// not all of them return promises from the chrome.* APIs.
const getItem = (key) =>
  new Promise((resolve) => chrome.storage.local.get(key, (items) => resolve(items[key])));
const setItems = (items) =>
  new Promise((resolve) => chrome.storage.local.set(items, resolve));
const getAllTabs = () => new Promise((resolve) => chrome.tabs.query({}, resolve));
// Resolves to true if the tab opened. Browsers refuse at times, e.g. Chrome
// while a tab is being dragged or closed.
const openTab = (url) =>
  new Promise((resolve) =>
    chrome.tabs.create({ url }, () => resolve(!chrome.runtime.lastError))
  );

// Listener for chrome.runtime.onInstalled: marks the page as waiting, then
// tries to open it right away.
export async function scheduleFundraiserTab({ reason }) {
  if (reason !== 'update') return;
  if ((await getItem('fundraiser_shown')) === FUNDRAISER.id) return;
  await setItems({ fundraiser_pending: FUNDRAISER.id });
  await maybeShowFundraiserTab();
}

let checking = false;

// Called after an update and when the user switches tabs: opens the page if
// it's waiting and no tab is playing sound.
export async function maybeShowFundraiserTab() {
  if (checking || new Date() >= FUNDRAISER.end) return;
  checking = true;
  try {
    if ((await getItem('fundraiser_shown')) === FUNDRAISER.id) return;
    if ((await getItem('fundraiser_pending')) !== FUNDRAISER.id) return;
    const tabs = await getAllTabs();
    if (tabs.some((tab) => tab.audible)) return;
    // Record it as shown only once the tab has opened. If it didn't, it stays
    // waiting and the next tab switch tries again.
    if (!(await openTab(FUNDRAISER.url))) return;
    await setItems({
      fundraiser_pending: null,
      fundraiser_shown: FUNDRAISER.id,
    });
  } finally {
    checking = false;
  }
}
