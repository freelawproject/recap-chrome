import { getCourtFromUrl } from './url_and_cookie_helpers.js';

let isSafari =
  /Safari/.test(navigator.userAgent) &&
  !/Chrome|Chromium/.test(navigator.userAgent);
let executionWorld = isSafari ? 'MAIN' : chrome.scripting.ExecutionWorld.MAIN;

export function chooseVariant(details) {
  const options = ['A-A', 'A-C', 'B-B', 'B-D'];
  const randomIndex = Math.floor(Math.random() * options.length);
  let variant = options[randomIndex];
  chrome.storage.local.set({ variant: variant });
}

// A navigation can replace the frame between the tab update and injection.
async function injectIntoFrame(details, sendResponse) {
  try {
    const results = await chrome.scripting.executeScript(details);
    sendResponse?.(results);
  } catch (error) {
    if (/Frame with ID \d+ was removed|No tab with id|No frame with id|The tab was closed/i.test(error.message)) {
      console.debug('RECAP: Tab navigated away during injection.');
    } else {
      console.error('RECAP: Script injection failed', error);
    }
    sendResponse?.(null);
  }
}

export function executeScripts(tabId, injectDetailsArray) {
  // This method uses programmatic injection to load content scripts.
  // Pass the files in their listed order in a single call to avoid
  // overlapping asynchronous injections.
  //
  // See https://github.com/freelawproject/recap-chrome/pull/340
  // for the original ordering issue in Firefox.
  return injectIntoFrame({
    target: { tabId },
    files: injectDetailsArray.map(details => details.file),
  });
}

export async function injectContentScript(tabId, status, url) {
  if (status == 'complete' && getCourtFromUrl(url)) {
    chrome.tabs.sendMessage(
      tabId,
      { message: 'content_script_status' },
      async function (msg) {
        if (chrome.runtime.lastError) {
          console.info('RECAP: Content scripts are not loaded yet');
        }
        msg = msg || {};
        if (msg.status != 'loaded') {
          console.info('RECAP: Injecting content scripts');
          executeScripts(tabId, [
            { file: 'InjectManager.js' },
            { file: 'assets/js/jquery.js' },
            { file: 'assets/js/FileSaver.js' },
            { file: 'assets/js/moment.js' },
            { file: 'assets/js/livestamp.js' },
            { file: 'assets/js/bootstrap.bundle.js' },
            { file: 'action_button.js' },
            { file: 'pdf_upload.js' },
            { file: 'utils.js' },
            { file: 'pacer.js' },
            { file: 'content_delegate.js' },
            { file: 'appellate/utils.js' },
            { file: 'appellate/appellate.js' },
            { file: 'utils/fetch.js' },
            { file: 'utils/notifier.js' },
            { file: 'content.js' },
          ]);
        }
      }
    );
  }
}

export function getAndStoreMetaData(req, sender, sendResponse) {
  const getViewMetaData = () => {
    // The ACMS site exposes a data object (`window.showDocViewModel`) on the
    // global scope. Rather than traversing the DOM or inspecting framework
    // internals, we read directly from this object to efficiently capture the
    // data needed for RECAP.
    sessionStorage.setItem(
      'recapDocViewModel',
      JSON.stringify(window.showDocViewModel)
    );
    return true;
  };
  return injectIntoFrame({
      target: { tabId: sender.tab.id },
      func: getViewMetaData,
      world: executionWorld,
    }, sendResponse);
}

export function getDocumentDataFromDownloadModal(req, sender, sendResponse) {
  const getDocumentData = () => {
    try {
      // Access the DownloadConfirmation instance via the global
      // ShowDocPageInitializer -> DocumentModalManager -> currentComponent.
      // chain currentComponent holds the DownloadConfirmation object that was
      // created when the user clicked a document link in the docket.
      const component =
        window.showDocPageInitializer.modalManager.currentComponent;

      const detail = {
        // The docket entry ID that triggered the modal. This is the unique
        // identifier (GUID) from the clicked link's data-docket-entry-id
        // attribute.
        docketEntryId: component.docketEntryId || null,
        // The full array of document objects associated with this download.
        // Each object contains properties like name, documentUrl,
        // docketDocumentDetailsId, pageCount, billablePages, cost, etc.
        docketEntryDocuments: component.docketEntryDocuments,
      };

      // Store the result in sessionStorage so it can be read back by
      // the content scripts. Using sessionStorage as a bridge between
      // the page context and the extension context.
      sessionStorage.setItem(
        'recapDownloadDocumentData',
        JSON.stringify(detail)
      );
    } catch (e) {
      // If the modal isn't open or the component chain is unavailable,
      // store an error result instead.
      sessionStorage.setItem(
        'recapDownloadDocumentData',
        JSON.stringify({
          docketEntryId: null,
          docketEntryDocuments: [],
          error: e.message,
        })
      );
    }
    return true;
  };
  return injectIntoFrame({
      target: { tabId: sender.tab.id },
      func: getDocumentData,
      world: executionWorld,
    }, sendResponse);
}

export function overwriteSubmitMethod(req, sender, sendResponse) {
  const _overwriteScript = () => {
    document.createElement('form').__proto__.submit = function () {
      this.id = 'form' + new Date().getTime();
      // Gets a reference to the custom button for users with
      // filing permissions.
      let filerButton = document.getElementsByClassName(
        'recap-bttn-for-filers'
      );
      // Check if there are any buttons found and if the button hasn't been
      // clicked yet (doesn't have the 'clicked' attribute).
      if (filerButton.length && !filerButton[0].hasAttribute('clicked')) {
        // If the button exists but wasn't clicked, set a data attribute on the
        // form to prevent uploading the PDF document.
        this.dataset.stopUpload = true;
      }
      window.postMessage({ id: this.id }, '*');
    };
    return true;
  };

  return injectIntoFrame({
      target: { tabId: sender.tab.id },
      func: _overwriteScript,
      world: executionWorld,
    }, sendResponse);
}
