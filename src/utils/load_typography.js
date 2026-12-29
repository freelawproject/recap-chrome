// A linked stylesheet resolves font URLs against the extension, not the court page.
const typography = document.createElement('link');
typography.rel = 'stylesheet';
typography.href = chrome.runtime.getURL('assets/css/typography.css');
document.head.appendChild(typography);
