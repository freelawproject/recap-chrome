// Returns true if the receipts are disabled globally
export function areTransactionReceiptsDisabled(cookie) {
  return cookie && cookie.value.match(/receipt=N/);
}

export function isACMSWebsite(url){
  // Checks if the given URL belongs to ACMS
  return url.toLowerCase().includes('azurewebsites.us');
}

export function getCourtFromUrl(url) {
  // This function is used as a security check to ensure that no components of
  // RECAP are being used outside of PACER/ECF/ACMS. Be sure tests pass
  // appropriately before tweaking these regexes.
  if (!url) {
    return null;
  }

  let match;
  // CM/ECF and PACER
  match = url
    .toLowerCase()
    .match(/^\w+:\/\/(ecf|pacer)\.(\w+)(?:\.audio)?\.uscourts\.gov(?:\/.*)?$/);
  if (match) {
    return match[2];
  }

  // ACMS
  match = url
    .toLowerCase()
    .match(/^\w+:\/\/(\w+)-showdoc\.azurewebsites\.us(?:\/.*)?$/);
  if (match) {
    return match[1];
  }

  return null;
}

// PacerPref is only relevant on web PACER/CM/ECF pages, not ACMS or browser tabs.
export function readPacerReceiptPreference(url, callback) {
  if (!/^https?:\/\//i.test(url || '') || !getCourtFromUrl(url) || isACMSWebsite(url)) {
    callback(null);
    return;
  }

  chrome.cookies.get({ url, name: 'PacerPref' }, (cookie) => {
    // A supported host can still have its permission withheld.
    callback(chrome.runtime.lastError ? null : cookie);
  });
}
