describe('The ContentDelegate class', () => {
  const tabId = 1234;
  const districtCourtURI = 'https://ecf.dcd.uscourts.gov';
  const zipPreDownloadPath =
    '/cgi-bin/show_multidocs.pl?caseid=178502&arr_de_seq_nums=5&magic_num=&pdf_header=&hdr=&pdf_toggle_possible=&zipit=1';
  const zipPreDownloadUrl = districtCourtURI.concat(zipPreDownloadPath);
  const expectedOnclick =
    "parent.location='/cgi-bin/show_multidocs.pl?caseid=178502&arr_de_seq_nums=5&magic_num=&pdf_header=&hdr=&pdf_toggle_possible=&zipit=1&caseid=178502&zipit=1&magic_num=&arr_de_seq_nums=5&got_warning=&create_roa=&create_appendix=&bates_format=&dkt=&got_receipt=1'";
  const appendixOnClickUrl =
    "parent.location='/cgi-bin/show_multidocs.pl?caseid=44812&pdf_header=1&pdf_toggle_possible=1&caseid=44812&zipit=2&magic_num=&arr_de_seq_nums=13&got_warning=&create_roa=1&create_appendix=1&bates_format=_lt_pagenum_gt_&restricted_entries=on&sealed_entries=on&dkt=a3771446998&got_receipt=1'";
  const eventUrl =
    '/cgi-bin/show_multidocs.pl?caseid=178502&arr_de_seq_nums=5&magic_num=&pdf_header=&hdr=&pdf_toggle_possible=&zipit=1&caseid=178502&zipit=1&magic_num=&arr_de_seq_nums=5&got_warning=&create_roa=&create_appendix=&bates_format=&dkt=&got_receipt=1';

  const blob = new Blob([new ArrayBuffer(1000)], { type: 'application/zip' });

  const zipFileContentDelegate = new ContentDelegate(
    1234,
    zipPreDownloadUrl,
    zipPreDownloadPath,
    'canb',
    undefined, // caseId
    undefined, // docId
    [] // links
  );

  let fakeBackgroundFetch = ({ action, data }) => {
    switch (action) {
      case 'upload':
        return new Promise((resolve, reject) => resolve({}));
    }
  };

  describe('attempts to download a zip file', () => {
    let nativeFetch;
    beforeEach(async () => {
      const dataUrl = await blobToDataURL(
        new Blob([new ArrayBuffer(1000), { type: 'application/zip' }])
      );
      window.chrome = {
        storage: {
          local: {
            get: jasmine.createSpy('get').and.callFake((key, cb) => {
              cb({
                options: {
                  recap_enabled: true,
                  ['ia_style_filenames']: true,
                  ['lawyer_style_filenames']: false,
                  ['external_pdf']: true,
                },
                [tabId]: {
                  ['zip_blob']: dataUrl,
                  docsToCases: { ['034031424909']: '531591' },
                },
              });
            }),
            remove: jasmine.createSpy('remove').and.callFake(() => {}),
            set: jasmine.createSpy('set').and.callFake(function () {}),
          },
        },
      };
      nativeFetch = window.fetch;
      spyOn(window, 'fetch').and.callFake((url, options) => {
        const res = {};
        res.status = jasmine
          .createSpy()
          .and.callFake(() => Promise.resolve('200'));
        res.text = jasmine
          .createSpy()
          .and.callFake(() =>
            Promise.resolve(
              `<html><iframe src="/cgi-bin/show_temp.pl?test"></iframe></html>`
            )
          );
        res.json = jasmine
          .createSpy()
          .and.callFake(() => Promise.resolve({ result: true }));
        res.blob = jasmine
          .createSpy()
          .and.callFake(() => Promise.resolve(blob));
        return Promise.resolve(res);
      });
      window.saveAs = jasmine
        .createSpy('saveAs')
        .and.callFake((blob, filename) => Promise.resolve(true));
      spyOn(window, 'addEventListener').and.callThrough();
    });

    afterEach(() => {
      document.querySelectorAll('#cmecfMainContent, #loading-message').forEach(node => node.remove());
      document.querySelectorAll('button').forEach(button => {
        if (button.textContent === 'Download Documents') button.parentElement.remove();
      });
      delete window.chrome;
      window.fetch = nativeFetch;
    });

    describe('handleZipFilePageView', () => {
      cd = zipFileContentDelegate;

      beforeEach(() => {
        document.querySelector = jasmine
          .createSpy('querySelector')
          .and.callFake((id) =>
            document.querySelectorAll(id).length
              ? document.querySelectorAll(id)[0]
              : null
          );
      });

      describe('it is not a downloadAllDocumentsPage', () => {
        it('should do nothing', () => {
          cd.handleZipFilePageView();
          expect(window.addEventListener).not.toHaveBeenCalled();
        });
      });

      // see https://github.com/freelawproject/recap/issues/290
      describe('it is on an AppendixDownloadPage', () => {
        beforeEach(() => {
          const form = document.createElement('form');
          form.setAttribute('action', 'jackson');
          const input1 = document.createElement('input');
          input1.setAttribute('value', 'Download Documents');
          input1.setAttribute('onclick', appendixOnClickUrl);
          input1.setAttribute('type', 'button');
          form.appendChild(input1);
          document.body.appendChild(form);
        });

        afterEach(() => {
          const form = document.querySelector('form');
          if (form) {
            form.remove();
          }
          const scripts = [...document.getElementsByTagName('script')];
          const script = scripts.find((script) =>
            script.innerText.match(/^let\sforms/)
          );
          if (script) {
            script.remove();
          }
        });

        it('should do nothing', () => {
          cd.handleZipFilePageView();
          expect(window.addEventListener).not.toHaveBeenCalled();
        });
      });

      describe('it is a downloadAllDocumentPage', () => {
        beforeEach(() => {
          const form = document.createElement('form');
          form.setAttribute('action', 'jackson');
          const input1 = document.createElement('input');
          input1.setAttribute('value', 'Download Documents');
          input1.setAttribute('onclick', expectedOnclick);
          input1.setAttribute('type', 'button');
          form.appendChild(input1);
          document.body.appendChild(form);
        });

        afterEach(() => {
          const form = document.querySelector('form');
          if (form) {
            form.remove();
          }
          const scripts = [...document.getElementsByTagName('script')];
          const script = scripts.find((script) =>
            script.innerText.match(/^let\sforms/)
          );
          if (script) {
            script.remove();
          }
        });

        it('should contain a Download Documents Button', () => {
          const button = document.querySelector(
            'input[value="Download Documents"]'
          );
          expect(button).toBeTruthy();
        });

        it('the Download Documents button should have an onclick attribute', () => {
          const button = document.querySelector(
            'input[value="Download Documents"]'
          );
          const onclick = button.getAttribute('onclick');
          expect(onclick).toEqual(expectedOnclick);
        });

        it('should remove the onclick attribute from the form and input', () => {
          cd.handleZipFilePageView();
          const input = document.querySelector(
            'input[value="Download Documents"]'
          );
          expect(input.onclick).not.toBeTruthy();
        });

        it('handles the download button directly', () => {
          spyOn(cd, 'onDownloadAllSubmit');
          cd.handleZipFilePageView();
          document.querySelector('button').click();
          expect(cd.onDownloadAllSubmit).toHaveBeenCalledWith({ data: { id: eventUrl } });
        });
      });
    });

    describe('onDownloadAllSubmit', function () {
      beforeEach(async () => {
        cd.zipStarted = false;
        window.chrome.storage.local.set.and.callFake((data, cb) => cb());
        spyOn(HTMLAnchorElement.prototype, 'click');
        dispatchBackgroundFetch = jasmine
          .createSpy()
          .and.callFake(fakeBackgroundFetch);
        dispatchBackgroundNotifier = jasmine.createSpy();
        spyOn(history, 'pushState').and.callFake((...args) => {});
        document.getElementById = jasmine
          .createSpy('getElementById')
          .and.callFake((id) => document.querySelectorAll(`#${id}`)[0]);

        mainContainer = document.createElement('div');
        mainContainer.id = 'cmecfMainContent';
        document.body.appendChild(mainContainer);

        await cd.onDownloadAllSubmit({ data: { id: eventUrl } });
      });

      it('saves the Texas receipt ZIP even if the upload fails', async () => {
        cd.zipStarted = false;
        mainContainer.innerHTML = '<table><tr><td>Description:</td><td>Image146-0</td>' +
          '<td>Case Number:</td><td>6:24-cv-00197-CRW</td></tr></table>';
        cd.court = 'txwd';
        window.chrome.storage.local.get.and.callFake((key, cb) =>
          cb({ options: { recap_enabled: true, lawyer_style_filenames: true } }));
        dispatchBackgroundFetch.and.resolveTo({ error: 'Upload failed' });
        window.fetch.and.resolveTo(new Response(blob));
        await cd.onDownloadAllSubmit({ data: { id: '/cgi-bin/show_multidocs.pl?caseid=1172783322&zipit=1' } });
        expect(mainContainer.querySelector('a').download).toBe('W.D.Tex._6:24-cv-00197-CRW_146.zip');
        expect(mainContainer.textContent).toContain('could not confirm the upload');
        cd.court = 'canb';
      });

      it('saves the file only once even if both receipt buttons are clicked', async () => {
        await cd.onDownloadAllSubmit({ data: { id: eventUrl } });
        expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
        expect(dispatchBackgroundFetch).toHaveBeenCalledTimes(1);
      });

      it('fetches the page html and extracts the zipFile url', function () {
        expect(window.fetch).toHaveBeenCalled();
      });

      it('downloads the zipFile and stores it in chrome storage', () => {
        expect(window.chrome.storage.local.set).toHaveBeenCalled();
      });

      it('checks options to see if recap is enabled', function () {
        expect(window.chrome.storage.local.get).toHaveBeenCalled();
      });

      it('uploads the Zip file to RECAP', function () {
        expect(dispatchBackgroundFetch).toHaveBeenCalled();
      });

      it('redirects the user to the download page and forwards the zip file', function () {
        expect(history.pushState).toHaveBeenCalled();
      });

      it('calls the notifier once the upload finishes', function () {
        expect(dispatchBackgroundNotifier).toHaveBeenCalled();
      });
    });
  });
});
