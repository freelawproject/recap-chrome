//  Abstraction of content scripts to make them modular and testable.
//  Functions:
//  checkRestrictions
//  findAndStorePacerIds
//  handleDocketQueryUrl
//  handleDocketDisplayPage
//  handleAttachmentPageMenu
//  handleSingleDocumentPageCheck
//  handleOnDocumentViewSubmit
//  showPdfPage
//  handleSingleDocumentPageView
//  handleRecapLinkClick
//  attachRecapLinkToEligibleDocs
//  onDownloadAllSubmit
//  handleZipFilePageView
let ContentDelegate = function (
  tabId,
  url,
  path,
  court,
  pacer_case_id,
  pacer_doc_id,
  links
) {
  this.tabId = tabId;
  this.url = url;
  this.path = path;
  this.court = court;
  this.pacer_case_id = pacer_case_id;
  if (pacer_doc_id) {
    this.pacer_doc_id = pacer_doc_id;
    this.pacer_doc_ids = [pacer_doc_id];
  } else {
    this.pacer_doc_ids = [];
  }
  this.links = links || [];

  this.restricted = this.checkRestrictions();
};

// Check for document restrictions
ContentDelegate.prototype.checkRestrictions = function () {
  // Some documents are restricted to case participants. Typically
  // this is offered with either an interstitial page (in the case
  // of free looks) or an extra box on the receipt page. In both cases
  // it's something like this:
  //
  // <table><tbody>
  //   <tr><td>Warning!</td></tr>
  //   <tr><td><b>This document is restricted to court users,
  //              case participants and public terminal users.</b></td></tr>
  // </tbody></table>
  //
  // The exact text will change, depending on the circumstances. For
  // sealed documents, e.g., ohsd offers:
  //
  //   "The document you are about to view is SEALED; do not allow it
  //   to be seen by unauthorized persons."
  //
  // Sealing behavior differs from CMECF instance to CMECF instance.
  //
  // Be somewhat paranoid about this and check for either a "Warning!"
  // in the first <td> cell of a table, as well as any <b> containing
  // "document is restricted", "SEALED", or "do not allow it to be seen".
  // Case-insensitively.

  // The regexes below are pretty broad by design.
  // Only trigger this code on doc1 pages.
  if (!PACER.isSingleDocumentPage(this.url, document)) {
    return false;
  }

  let restrictedDoc = false;

  for (let td of document.querySelectorAll('table td:first-child')) {
    if (td.textContent.match(/Warning!/)) {
      restrictedDoc = true;
      break;
    }
  }

  for (let td of document.querySelectorAll('b')) {
    if (td.textContent.match(/document is restricted|SEALED|do not allow it to be seen/i)) {
      restrictedDoc = true;
      break;
    }
  }

  if (restrictedDoc) {
    console.log('RECAP: Restricted document detected. Skipping upload.');
    // We would like to alter the [R] icon to indicate what's going
    // on, but we cannot call chrome.browserAction.setIcon()
    // here. Instead, we'd need to send a message to the background
    // script? ughhhh. Punt for now.

    // Insert a RECAP banner near the end of the form, before the action button.
    // Ideally this would have some RECAP branding, icon/logo, etc.

    // Ideally we target the form <input>, but absent that
    // we just go to the end of the final form.
    // Should we just always go the end of the final form?
    let target =
      document.querySelector('form input') ||
      document.forms[document.forms.length - 1].lastChild;

    // Nested div for horizontal centering.
    target.insertAdjacentHTML(
      'beforebegin',
      `<div style="text-align: center">
              <div style="display: inline-block; text-align: left; align: top">
                <div class="recap-banner" style="display: table">
                  <div style="display: table-cell; padding: 12px; ">
                    <img src="${chrome.runtime.getURL('assets/images/disabled-38.png')}"
                         style="width: auto; height: auto">
                  </div>
                  <div style="display: table-cell; vertical-align: middle">This document <b>will not be uploaded</b> to the RECAP Archive because the RECAP extension has detected that it may be restricted from public distribution.
                  </div>
                </div>
              </div>
            </div>`
    );
  }

  return restrictedDoc;
};

// Use a variety of approaches to get and store pacer_doc_id to pacer_case_id
// mappings in local storage.
ContentDelegate.prototype.findAndStorePacerDocIds = async function () {

  // Not all pages have a case ID, and there are corner-cases in merged dockets
  // where there are links to documents on another case.
  let page_pacer_case_id = this.pacer_case_id
    ? this.pacer_case_id
    : await getPacerCaseIdFromPacerDocId(this.tabId, this.pacer_doc_id);

  let docsToCases = {};

  // Try getting a mapping from a pacer_doc_id in the URL to a
  if (
    this.pacer_doc_id &&
    page_pacer_case_id &&
    typeof page_pacer_case_id === 'string'
  ) {
    debug(3, `Z doc ${this.pacer_doc_id} to ${page_pacer_case_id}`);
    docsToCases[this.pacer_doc_id] = page_pacer_case_id;
  }
  for (let i = 0; i < this.links.length; i++) {
    let link = this.links[i];
    if (PACER.isDoc1Url(link.href)) {
      let pacer_doc_id = PACER.getDocumentIdFromUrl(link.href);
      $(link).data('pacer_doc_id', pacer_doc_id);
      this.pacer_doc_ids.push(pacer_doc_id);

      let onclick = link.getAttribute('onclick');
      let goDLS = PACER.parseGoDLSFunction(onclick);

      if (goDLS && goDLS.de_caseid) {
        docsToCases[pacer_doc_id] = goDLS.de_caseid;
        debug(3, `Y doc ${pacer_doc_id} to ${goDLS.de_caseid}`);
      } else if (page_pacer_case_id) {
        docsToCases[pacer_doc_id] = page_pacer_case_id;
        debug(3, `X doc ${pacer_doc_id} to ${page_pacer_case_id}`);
      }
    }
  }
  // save JSON object in chrome storage under the tabId
  // append caseId if a docketQueryUrl
  const payload = {};
  // Only update the `docsToCases` mapping in the storage if it contains data.
  if (Object.keys(docsToCases).length) payload['docsToCases'] = docsToCases;

  if (!!this.pacer_doc_id) {
    payload['docId'] = this.pacer_doc_id;
  }
  if (PACER.isDocketQueryUrl(this.url) && page_pacer_case_id) {
    payload['caseId'] = page_pacer_case_id;
    payload['docketNumber'] = '';
  }

  updateTabStorage({
    [this.tabId]: payload,
  });
};

// If this is a docket query page, add RECAP email advertisement.
ContentDelegate.prototype.addRecapEmailAdvertisement = async function () {
  if (
    !(
      PACER.isBlankQueryReportUrl(this.url) ||
      PACER.isManageAccountPage(this.url)
    )
  ) {
    return;
  }
  let form;

  if (!PACER.hasFilingCookie(document.cookie)) {
    return;
  }

  if (PACER.isBlankQueryReportUrl(this.url)) {
    form = document.querySelector('form');
    if (!document.querySelector('.recap-email-banner')) {
      form.appendChild(recapEmailBanner());
    }
  } else {
    form = document.querySelector('#popupForm');
    if (!document.querySelector('.recap-email-banner-full')) {
      form.after(recapEmailBanner('recap-email-banner-full'));
    }
  }
};

// If this is a docket query page, ask RECAP whether it has the docket page.
ContentDelegate.prototype.handleDocketQueryUrl = async function () {
  if (!PACER.isDocketQueryUrl(this.url)) {
    return;
  }

  let docketData = await dispatchBackgroundFetch({
    action: 'getAvailabilityForDocket',
    data: {
      court: PACER.convertToCourtListenerCourt(this.court),
      pacer_case_id: this.pacer_case_id,
    },
  });

  let docketDataCount = docketData.results.length;
  if (docketDataCount === 1) {
    PACER.removeBanners();
    const dateToInput = document.querySelector('input[name=date_to]');
    const form = document.querySelector('form');
    const div = document.createElement('div');

    div.classList.add('recap-banner');
    div.appendChild(recapAlertButton(this.court, this.pacer_case_id, true));
    form.appendChild(recapBanner(docketData.results[0]));
    form.appendChild(div);

    if (docketData.results[0].date_last_filing)
      dateToInput.after(recapAddLatestFilingButton(docketData.results[0]));
  } else {
    PACER.handleDocketAvailabilityMessages(docketDataCount);
  };
};

// If this is a docket page, upload it to RECAP.
ContentDelegate.prototype.handleDocketDisplayPage = async function () {
  // helper functions
  const createActionButtonTr = () => {
    const tr = document.createElement('tr');
    tr.appendChild(recapActionsButton(this.court, this.pacer_case_id, false));
    return tr;
  };

  // If it's not a docket display URL or a docket history URL, punt.
  let isDocketDisplayUrl = PACER.isDocketDisplayUrl(this.url);
  let isDocketHistoryDisplayUrl = PACER.isDocketHistoryDisplayUrl(this.url);
  if (!(isDocketHistoryDisplayUrl || isDocketDisplayUrl)) return;

  // check for more than one radioDateInput and return if true
  // (you are on an interstitial page so no docket to display)
  const radioDateInputs = [...document.getElementsByTagName('input')].filter(
    (input) => input.name === 'date_from' && input.type === 'radio'
  );
  if (radioDateInputs.length > 1) return;

  // check if appellate
  // let isAppellate = PACER.isAppellateCourt(this.court);

  // If initialization yielded no case id, derive it from the page itself:
  // the sheet's goDLS document links carry it. The per-tab cached id is
  // the LAST resort — it can belong to a different case viewed earlier in
  // this tab. An id the page context already provided is never overridden:
  // consolidated member dockets legitimately link the lead case's
  // documents, so the goDLS plurality only speaks when nothing else does.
  if (!this.pacer_case_id) {
    const pageCaseId = PACER.getCaseIdFromDocketDisplayLinks(this.links);
    const tabStorage = (await getItemsFromStorage(this.tabId)) || {};
    if (pageCaseId) {
      if (tabStorage.caseId && tabStorage.caseId !== pageCaseId) {
        console.warn(
          `RECAP: Ignoring cached case id ${tabStorage.caseId}: the ` +
            `docket's own links say it belongs to case ${pageCaseId}.`
        );
      }
      this.pacer_case_id = pageCaseId;
      // Seed the tab's cached case ID so a later docket-report load in this
      // same tab starts with the correct case ID instead of a stale one.
      await saveCaseIdinTabStorage({ tabId: this.tabId }, pageCaseId);
    } else {
      this.pacer_case_id = tabStorage.caseId;
    }
  }

  // If we don't have this.pacer_case_id at this point, punt.
  if (!this.pacer_case_id) return;

  const tableBody = document.querySelector('tbody');
  const existingActionButton = document.getElementById('recap-action-button');
  if (!existingActionButton) {
    const tr = createActionButtonTr();
    tableBody.insertBefore(tr, tableBody.childNodes[0]);
  }

  let docketData = await dispatchBackgroundFetch({
    action: 'getAvailabilityForDocket',
    data: {
      court: PACER.convertToCourtListenerCourt(this.court),
      pacer_case_id: this.pacer_case_id,
    },
  });
  let docketDataCount = docketData.results.length;
  if (docketDataCount === 1) {
    addAlertButtonInRecapAction(this.court, this.pacer_case_id);
    let cl_id = getClIdFromAbsoluteURL(docketData.results[0].absolute_url);
    addSearchDocketInRecapAction(cl_id);
  } else {
    PACER.handleDocketAvailabilityMessages(docketDataCount);
  }
  // if you've already uploaded the page, return
  if (history.state && history.state.uploaded) return;

  const options = await getItemsFromStorage('options');

  if (!options['recap_enabled']) {
    console.info('RECAP: Not uploading docket. RECAP is disabled.');
    return;
  }

  let upload;
  if (isDocketDisplayUrl) {
    upload = await dispatchBackgroundFetch({
      action: 'upload',
      data: {
        court: PACER.convertToCourtListenerCourt(this.court),
        pacer_case_id: this.pacer_case_id,
        upload_type: 'DOCKET',
        html: document.documentElement.innerHTML,
      },
    });
  } else if (isDocketHistoryDisplayUrl) {
    upload = await dispatchBackgroundFetch({
      action: 'upload',
      data: {
        court: PACER.convertToCourtListenerCourt(this.court),
        pacer_case_id: this.pacer_case_id,
        upload_type: 'DOCKET_HISTORY_REPORT',
        html: document.documentElement.innerHTML,
      },
    });
  }
  if (upload.error) return;

  addAlertButtonInRecapAction(this.court, this.pacer_case_id);
  history.replaceState({ uploaded: true }, '');
  await dispatchBackgroundNotifier({
    action: 'showUpload',
    title: 'Page Successfully Uploaded',
    message: 'Docket uploaded to the public RECAP Archive.',
  });
};

// If this is a document's menu of attachments (subdocuments), upload it to
// RECAP.
ContentDelegate.prototype.handleAttachmentMenuPage = async function () {
  if (history.state && history.state.uploaded) return;

  if (!PACER.isAttachmentMenuPage(this.url, document)) return;

  const options = await getItemsFromStorage('options');

  if (!options['recap_enabled']) {
    console.info('RECAP: Not uploading attachment menu. RECAP is disabled.');
    return;
  }

  if (!this.pacer_case_id)
    this.pacer_case_id = await getPacerCaseIdFromPacerDocId(
      this.tabId,
      this.pacer_doc_id
    );

  // If we don't have this.pacer_case_id at this point, punt.
  if (!this.pacer_case_id) return;

  const upload = await dispatchBackgroundFetch({
    action: 'upload',
    data: {
      court: PACER.convertToCourtListenerCourt(this.court),
      pacer_case_id: this.pacer_case_id,
      upload_type: 'ATTACHMENT_PAGE',
      html: document.documentElement.innerHTML,
    },
  });
  if (upload.error) return;

  history.replaceState({ uploaded: true }, '');
  await dispatchBackgroundNotifier({
    action: 'showUpload',
    title: 'Page Successfully Uploaded',
    message: 'Menu page uploaded to the public RECAP Archive.',
  });
};

//if this a iquery page with case information, upload it to RECAP
ContentDelegate.prototype.handleiQuerySummaryPage = async function () {
  // avoid uploading the same page multiple times
  if (history.state && history.state.uploaded) return;

  if (!PACER.isIQuerySummaryURL(this.url)) return;

  if (PACER.isSelectAPersonPage()) {
    // This if statement will end this function early if the user reaches
    // this page.
    return;
  }

  if (!this.pacer_case_id && !PACER.isCaseQueryAdvance()) {
    let caseId = PACER.getCaseIdFromIQuerySummary();
    // End this function early if we're not able to find a case id
    if (!caseId) return;
    this.pacer_case_id = caseId;
  }

  const options = await getItemsFromStorage('options');
  if (!options['recap_enabled']) {
    console.info('RECAP: Not uploading iquery page. RECAP is disabled.');
    return;
  }

  let upload_type = PACER.isCaseQueryAdvance()
    ? 'CASE_QUERY_RESULT_PAGE'
    : 'IQUERY_PAGE';
  const upload = await dispatchBackgroundFetch({
    action: 'upload',
    data: {
      court: PACER.convertToCourtListenerCourt(this.court),
      pacer_case_id: this.pacer_case_id,
      upload_type: upload_type,
      html: document.documentElement.innerHTML,
    },
  });
  if (upload.error) return;

  history.replaceState({ uploaded: true }, '');
  await dispatchBackgroundNotifier({
    action: 'showUpload',
    title: 'Page Successfully Uploaded',
    message: 'iQuery page uploaded to the public RECAP Archive.',
  });
};

// If this page offers a single document, ask RECAP whether it has the document.
ContentDelegate.prototype.handleSingleDocumentPageCheck = async function () {
  if (!PACER.isSingleDocumentPage(this.url, document)) return;

  let clCourt = PACER.convertToCourtListenerCourt(this.court);
  const recapLinks = await dispatchBackgroundFetch({
    action: 'getAvailabilityForDocuments',
    data: {
      docket_entry__docket__court: clCourt,
      pacer_doc_id__in: this.pacer_doc_id,
    },
  });
  if (!recapLinks.results.length) return;
  console.info(
    'RECAP: Got results from API. Processing results to insert link'
  );
  let result = recapLinks.results.filter(
    (doc) => doc.pacer_doc_id === this.pacer_doc_id,
    this
  );
  if (!result.length) return;

  insertAvailableDocBanner(result[0].filepath_local, 'form');
};

ContentDelegate.prototype.onDocumentViewSubmit = async function (event) {
  // Security check to ensure message is from a PACER website.
  if (!PACER.getCourtFromUrl(event.origin)) {
    console.warn(
      'Received message from non PACER origin. This should only ' +
        'happen when the extension is being abused by a bad actor.'
    );
    return;
  }

  let previousPageHtml = copyPDFDocumentPage();
  let form = document.getElementById(event.data.id);

  let pdfData = PACER.parseDataFromReceipt();

  if (!pdfData || form.dataset.stopUpload) {
    form.submit();
    return;
  }

  // Now do the form request to get to the view page.  Some PACER sites will
  // return an HTML page containing an <iframe> that loads the PDF document;
  // others just return the PDF document.  As we don't know whether we'll get
  // HTML (text) or PDF (binary), we ask for an ArrayBuffer and convert later.
  $('body').css('cursor', 'wait');
  let data = new FormData(form);
  const resp = await window.fetch(form.action, {
    method: form.method,
    body: data
  });

  let requestHandler = handleDocFormResponse.bind(this);
  requestHandler(
    resp.headers.get('Content-Type'),
    await resp.blob(),
    null,
    previousPageHtml,
    pdfData
  );
};

// Given the HTML for a page with an <iframe> in it, downloads the PDF
// document in the iframe, displays it in the browser, and also
// uploads the PDF document to RECAP.
//
// The documentElement is provided via dependency injection so that it
// can be properly mocked in tests.
ContentDelegate.prototype.showPdfPage = async function (
  html,
  previousPageHtml,
  document_number,
  attachment_number,
  docket_number
) {
  let helperMethod = showAndUploadPdf.bind(this);
  await helperMethod(
    html,
    previousPageHtml,
    document_number,
    attachment_number,
    docket_number,
    this.pacer_doc_id,
    this.restricted
  );
};

// If this page offers a single document, intercept navigation to the document
// view page.  The "View Document" button calls the goDLS() function, which
// creates a <form> element and calls submit() on it, so we hook into submit().
ContentDelegate.prototype.handleSingleDocumentPageView = async function () {
  if (!PACER.isSingleDocumentPage(this.url, document)) return;

  if (PACER.hasFilingCookie(document.cookie)) {
    let table = document.querySelector('form > center');
    table.style.paddingBottom = '10px';

    // Create a new button for filers accounts and add onclick
    // event listener to intercept navigation to the PDF document
    let button = createRecapButtonForFilers('View and RECAP Document');
    let spinner = createRecapSpinner();
    button.addEventListener('click', async (event) => {
      // Get the button element that was actually clicked (event.target)
      let button = event.target;

      // Adds a 'clicked' attribute to the button as a flag for the background
      // service. This attribute indicates that the user specifically clicked
      // this custom button, triggering the upload process.
      button.setAttribute('clicked','');
      let spinner = document.getElementById('recap-button-spinner');
      if (spinner) spinner.classList.remove('recap-btn-spinner-hidden');

      return true;
    });
    // add the new button inside the form
    let form = document.querySelector('form');
    form.append(button);
    form.append(document.createTextNode('\u00A0'));
    form.append(spinner);
  }
  await overwriteFormSubmitMethod();

  // When we receive the message from the above submit method, submit the form
  // via XHR so we can get the document before the browser does.
  window.addEventListener(
    'message',
    this.onDocumentViewSubmit.bind(this),
    false
  );
};

// Check every link in the document to see if there is a free RECAP document
// available. If there is, put a link with a RECAP icon.
ContentDelegate.prototype.attachRecapLinkToEligibleDocs = async function () {
  let linkCount = this.pacer_doc_ids.length;
  console.info(
    'RECAP: Attaching links to all eligible documents ' + `(${linkCount} found)`
  );
  if (linkCount === 0) return;

  // Ask the server whether any of these documents are available from RECAP.
  let clCourt = PACER.convertToCourtListenerCourt(this.court);
  const recapLinks = await dispatchBackgroundFetch({
    action: 'getAvailabilityForDocuments',
    data: {
      docket_entry__docket__court: clCourt,
      pacer_doc_id__in: this.pacer_doc_ids.join(','),
    },
  });
  // return if there are no results
  if (!recapLinks) return;

  console.info(
    'RECAP: Got results from API. Processing results to attach links and ' +
      'icons where appropriate.'
  );
  for (let i = 0; i < this.links.length; i++) {
    let pacer_doc_id = $(this.links[i]).data('pacer_doc_id');
    if (!pacer_doc_id) continue;

    let result = recapLinks.results.filter(function (obj) {
      return obj.pacer_doc_id === pacer_doc_id;
    })[0];
    if (!result) continue;

    let href = `https://storage.courtlistener.com/${result.filepath_local}`;
    let recap_link = $('<a/>', {
      class: 'recap-inline',
      title: 'Available for free from the RECAP Archive.',
      href: href,
    });
    recap_link.append(
      $('<img/>').attr({
        src: chrome.runtime.getURL('assets/images/icon-16.png'),
      })
    );
    recap_link.insertAfter(this.links[i]);
  }
  let spinner = document.getElementById('recap-button-spinner');
  if (spinner) {
    spinner.classList.add('recap-btn-spinner-hidden');
  }
};

// PACER may return the ZIP directly or point to it from a download page.
ContentDelegate.prototype.onDownloadAllSubmit = async function (event) {
  // helper function - returns filename based on user preferences
  const generateFileName = (options, pacerCaseId) => {
    if (options.ia_style_filenames) {
      return ['gov', 'uscourts', this.court, pacerCaseId || 'unknown-case-id']
        .join('.')
        .concat('.zip');
    } else if (options.lawyer_style_filenames) {
      const cells = [...document.querySelectorAll('td')].map(cell => cell.textContent.trim());
      const document_number = cells.find(text => /Image\s*\d+-\d+/i.test(text))?.match(/\d+/)[0];
      const docket_number = cells[cells.indexOf('Case Number:') + 1];
      if (!document_number || !docket_number || !cells.includes('Case Number:')) {
        return pacerCaseId + '.zip';
      }
      return [PACER.COURT_ABBREVS[this.court], docket_number, document_number]
        .join('_')
        .concat('.zip');
    }
  };

  if (this.zipStarted) return;
  this.zipStarted = true;
  const message = document.createElement('div');
  message.id = 'loading-message';
  message.textContent = 'Downloading documents...';
  (document.getElementById('cmecfMainContent') || document.body).appendChild(message);
  let saved = false;
  try {
    const options = await getItemsFromStorage('options') || {};
    const url = new URL(event.data.id, window.location.href);
    const pacerCaseId = url.searchParams.get('caseid');
    if (!pacerCaseId || url.origin !== location.origin) throw Error('Invalid download URL');
    const filename = generateFileName(options, pacerCaseId) || pacerCaseId + '.zip';
    let response = await fetch(url);
    if (response.ok === false) throw Error('PACER download failed');
    if (!/^(application\/(zip|x-zip-compressed|octet-stream))/i.test(response.headers?.get('Content-Type'))) {
      const html = await response.text();
      const page = new DOMParser().parseFromString(html, 'text/html');
      const path = page.querySelector('iframe[src]')?.getAttribute('src') ||
        html.match(/\/cgi-bin\/show_temp\.pl\?[^"'\s<>;]+/)?.[0];
      if (!path) throw Error('Missing ZIP link');
      const zipUrl = new URL(path, response.url || url);
      if (zipUrl.origin !== url.origin) throw Error('Unexpected ZIP host');
      response = await fetch(zipUrl);
      if (response.ok === false) throw Error('ZIP download failed');
    }
    const blob = await response.blob();
    if (!blob.size || !/^(application\/(zip|x-zip-compressed|octet-stream))/i.test(blob.type)) {
      throw Error('Expected a ZIP file');
    }
    const link = document.createElement('a');
    link.id = 'recap-download';
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.textContent = 'Save ' + filename;
    message.replaceChildren(link);
    history.pushState({ content: document.body.innerHTML }, '');
    link.click();
    saved = true;
    if (!options.recap_enabled || this.restricted) return;
    const store = await getItemsFromStorage(this.tabId);
    await saveItemToStorage({ [this.tabId]: { ...store, zip_blob: await blobToDataURL(blob) } });
    const upload = await dispatchBackgroundFetch({
      action: 'upload',
      data: {
        court: PACER.convertToCourtListenerCourt(this.court),
        pacer_case_id: pacerCaseId,
        upload_type: 'ZIP',
        document: true,
      },
    });
    if (!upload || upload.error || upload.detail) throw Error('ZIP upload failed');
    await dispatchBackgroundNotifier({
      action: 'showUpload',
      title: 'File Successfully Uploaded',
      message: 'Zip uploaded to the public RECAP Archive',
    });
  } catch (error) {
    console.warn('RECAP: ZIP processing failed', error);
    message.append(saved ? ' - RECAP could not confirm the upload.' :
      ' RECAP could not retrieve the ZIP. Check PACER before trying again.');
  }
};

// Same as handleSingleDocumentPageView, but for zip files
ContentDelegate.prototype.handleZipFilePageView = function () {
  // return if not the download all page
  if (!PACER.isDownloadAllDocumentsPage(this.url, document)) return;

  // return if on the appellate courts
  if (PACER.isAppellateCourt(this.court)) {
    debug(4, 'No interposition for appellate downloads yet');
    return;
  }

  // extract the url from the onclick attribute from one of the two
  // "Download Documents" buttons
  const inputs = [...document.getElementsByTagName('input')];
  const targetInputs = inputs.filter(
    (input) => input.type === 'button' && input.value === 'Download Documents'
  );
  const url = targetInputs[0]?.getAttribute('onclick')?.match(
    /(?:parent\.|window\.)?location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/
  )?.[1];
  if (!url || new URL(url, location.href).origin !== location.origin) return;

  const isAppendixPage = url.match(/create\_appendix\=1/);
  if (isAppendixPage) {
    debug(4, 'No interposition for appendix page downloads yet');
    return;
  }

  // imperatively manipulate hte dom elements without injecting a script
  if (PACER.hasFilingCookie(document.cookie)) {
    const inputs = [
      ...document.querySelectorAll("form > input[type='button']"),
    ];
    inputs.map((input) => {
      let button = createRecapButtonForFilers('Download and RECAP Documents');
      button.addEventListener('click', (event) => {
        event.preventDefault();
        this.onDownloadAllSubmit({ data: { id: url } });
      });
      // insert new button next to the "Download Documents" button
      input.after(button);
    });
  } else {
    // imperatively manipulate html dom elements without injecting a script
    targetInputs.forEach(input => {
      const form = input.closest('form');
      input.removeAttribute('onclick');
      input.disabled = true;
      if (form) form.hidden = true;
      const div = document.createElement('div');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Download Documents';
      button.addEventListener('click', () => this.onDownloadAllSubmit({ data: { id: url } }));
      div.appendChild(button);
      (form || input).before(div);
    });
  }
};

// If the page offers a combined document, inserts a warning to let
// the user know this document won't be uploaded.
ContentDelegate.prototype.handleCombinedPDFView = async function () {
  if (!PACER.isCombinedPdfPage(this.url, document)) return false;

  // Find all center divs, which typically wrap receipt tables.
  // Count the number of divs to determine how many documents are on the page.
  // Display a warning if there's more than one document.
  let transactionReceiptTables = document.querySelectorAll('center');
  if (transactionReceiptTables.length > 1) {
    let mainDiv = document.getElementById((id = 'cmecfMainContent'));
    pdfWarning = combinedPdfWarning();
    mainDiv.append(pdfWarning);
    return;
  }

  // Extract the URL from the `onclick` attribute of one of the "Download
  // Documents" buttons
  const inputs = [...document.getElementsByTagName('input')];
  const targetInputs = inputs.filter((input) => input.type === 'button');
  const url = targetInputs[0]
    .getAttribute('onclick')
    .replace(/p.*\//, '') // remove parent.location='/cgi-bin/
    .replace(/\'(?=$)/, ''); // remove endquote

  // Manipulate the dom elements without injecting a script
  if (PACER.hasFilingCookie(document.cookie)) {
    const inputs = [
      ...document.querySelectorAll("form > input[type='button']"),
    ];
    inputs.map((input) => {
      let button = createRecapButtonForFilers('Download and RECAP Document');
      let spinner = createRecapSpinner();
      button.addEventListener('click', (event) => {
        event.preventDefault();

        let spinners = document.querySelectorAll('.recap-btn-spinner-hidden');
        for (const spinner of spinners) {
          // Access and process each process result element here
          spinner.classList.remove('recap-btn-spinner-hidden');
        }

        window.postMessage({ id: url });
      });
      // insert new button next to the "Download Documents" button
      input.after(spinner);
      input.after(document.createTextNode('\u00A0'));
      input.after(button);
    });
  } else {
    const forms = [...document.querySelectorAll('form')];
    forms.map((form) => {
      form.removeAttribute('action');
      const input = form.querySelector('input');
      input.removeAttribute('onclick');
      input.disabled = true;
      form.hidden = true;
      const div = document.createElement('div');
      const button = document.createElement('button');
      button.textContent = 'View Document';
      button.addEventListener('click', () => window.postMessage({ id: url }));
      div.appendChild(button);
      const parentNode = form.parentNode;
      parentNode.insertBefore(div, form);
    });
  }
  // When we receive the message from the above submit method, submit the form
  // via fetch so we can get the document before the browser does.
  window.addEventListener('message', this.onDownloadSubmit.bind(this));

  this.pacer_doc_id = await checkSingleDocInCombinedPDFPage(
    this.tabId,
    this.court,
    this.pacer_doc_id
  );
};

ContentDelegate.prototype.onDownloadSubmit = async function (event) {
  // Make the Back button redisplay the previous page.
  window.onpopstate = function (event) {
    if (event.state.content) {
      document.documentElement.innerHTML = event.state.content;
    }
  };
  history.replaceState({ content: document.documentElement.innerHTML }, '');
  // tell the user to wait
  $('body').css('cursor', 'wait');

  let previousPageHtml = copyPDFDocumentPage();
  let pdfData = PACER.parseDataFromReceipt();

  const browserSpecificFetch =
    navigator.userAgent.indexOf('Safari') +
      navigator.userAgent.indexOf('Chrome') <
    0
      ? fetch
      : window.fetch;

  const documentRequest = await browserSpecificFetch(event.data.id);
  let documentBlob = await documentRequest.blob();

  let requestHandler = handleDocFormResponse.bind(this);
  requestHandler(
    documentRequest.headers.get('Content-Type'),
    documentBlob,
    null,
    previousPageHtml,
    pdfData
  );
};

ContentDelegate.prototype.handleClaimsPageView = async function () {
  // return if not a claims register page
  if (!PACER.isClaimsRegisterPage(this.url, document)) return;

  const pacerCaseId = this.pacer_case_id
    ? this.pacer_case_id
    : PACER.getCaseIdFromClaimsPage(document);

  // render the page as a string and upload it to recap
  const upload = await dispatchBackgroundFetch({
    action: 'upload',
    data: {
      court: PACER.convertToCourtListenerCourt(this.court),
      pacer_case_id: pacerCaseId,
      upload_type: 'CLAIMS_REGISTER_PAGE',
      html: document.documentElement.innerHTML,
    },
  });
  if (upload.error){
    console.error('Page not uploaded to the public RECAP archive.');
    return;
  }
  await dispatchBackgroundNotifier({
    action: 'showUpload',
    title: 'Page Successfully Uploaded',
    message: 'Claims page uploaded to the public RECAP Archive',
  });
};
