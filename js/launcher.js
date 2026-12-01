(function () {
  'use strict';

  const launcher = document.getElementById('unhosted-web-apps');
  const container = document.getElementById('unhosted-frame');
  const status = document.getElementById('unhosted-status');
  const back = document.getElementById('unhosted-back');
  const initialStatus = status.textContent;
  const appId = 'unhosted_web_apps';
  const storageOperations = new Set(['list', 'create', 'save', 'destroy']);
  let active;

  async function storage(app, message) {
    const { operation, key, props } = message;
    const response = await fetch(OC.generateUrl('/apps/' + appId + '/storage/' + app), {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        requesttoken: OC.requestToken,
      },
      body: JSON.stringify({ operation, id: key, props }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Nextcloud storage is unavailable.');
    return data.result;
  }

  async function hostedStorage(app, { method, path, body }) {
    const response = await fetch(OC.generateUrl('/apps/' + appId + '/hosted-storage/' + app), {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        requesttoken: OC.requestToken,
      },
      body: JSON.stringify({ method, path, body }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Nextcloud storage is unavailable.');
    return data;
  }

  async function files(operation, id, file) {
    const body = new FormData();
    body.set('operation', operation);
    if (id !== undefined) body.set('id', id);
    if (file) body.set('file', file);
    const response = await fetch(OC.generateUrl('/apps/' + appId + '/files'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { requesttoken: OC.requestToken },
      body,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Nextcloud Files is unavailable.');
    return data.result;
  }

  function fileId(subject) {
    if (typeof subject !== 'string' || !/^nextcloud-file:[1-9]\d*$/.test(subject)) throw new Error('Invalid file.');
    return subject.slice('nextcloud-file:'.length);
  }

  function dialog(title, run) {
    return new Promise(resolve => {
      const panel = document.createElement('dialog');
      const heading = document.createElement('h2');
      const body = document.createElement('div');
      const error = document.createElement('p');
      heading.textContent = title;
      panel.setAttribute('aria-label', title);
      error.setAttribute('role', 'status');
      let result;
      function button(label, action) {
        const item = document.createElement('button');
        item.type = 'button';
        item.textContent = label;
        item.addEventListener('click', async () => {
          item.disabled = true;
          error.textContent = '';
          try {
            await action();
          } catch (failure) {
            error.textContent = failure.message;
          } finally {
            item.disabled = false;
          }
        });
        return item;
      }
      function close(value) {
        result = value;
        panel.close();
      }
      panel.append(heading, body, error, button('Close', () => close()));
      panel.addEventListener('close', () => {
        panel.remove();
        resolve(result);
      }, { once: true });
      launcher.append(panel);
      panel.showModal();
      run({ body, button, close }).catch(failure => { error.textContent = failure.message; });
    });
  }

  function chooseFile(selectFolder, allowUpload) {
    return dialog(selectFolder ? 'Choose a file or folder' : 'Choose a file', async ({ body, button, close }) => {
      const path = [await files('describe')];
      async function show() {
        const folder = path.at(-1);
        const items = await files('children', folder.id);
        const actions = document.createElement('div');
        const list = document.createElement('ul');
        if (path.length > 1) actions.append(button('Go up', () => { path.pop(); return show(); }));
        if (selectFolder) actions.append(button('Choose this folder', () => close('nextcloud-file:' + folder.id)));
        if (allowUpload) {
          const upload = document.createElement('input');
          upload.type = 'file';
          upload.setAttribute('aria-label', 'File to upload');
          actions.append(upload, button('Upload here', async () => {
            if (!upload.files.length) return;
            const file = await files('upload', folder.id, upload.files[0]);
            close('nextcloud-file:' + file.id);
          }));
        }
        for (const file of items) {
          const entry = document.createElement('li');
          entry.append(button(file.name + (file.folder ? '/' : ''), () => {
            if (!file.folder) return close('nextcloud-file:' + file.id);
            path.push(file);
            return show();
          }));
          list.append(entry);
        }
        body.replaceChildren(actions, list);
      }
      await show();
    });
  }

  function shareFile(subject) {
    return dialog('Public link', async ({ body, button }) => {
      const id = fileId(subject);
      function show(file) {
        const description = document.createElement('p');
        description.textContent = file.publicUrl
          ? 'Anyone with this link can view ' + file.name + '.'
          : 'Create a link to let anyone view ' + file.name + '.';
        body.replaceChildren(description);
        if (file.publicUrl) {
          const link = document.createElement('a');
          link.href = file.publicUrl;
          link.textContent = file.publicUrl;
          body.append(link, button('Remove public link', async () => show(await files('share-remove', id))));
        } else {
          body.append(button('Create public link', async () => show(await files('share-create', id))));
        }
      }
      show(await files('share-status', id));
    });
  }

  async function dispatch(app, message, allowedFiles) {
    const { operation, subject } = message;
    if (storageOperations.has(operation)) return storage(app, message);
    if (app === 'webmarks' && operation === 'hosted-storage') return hostedStorage(app, message);
    if (app === 'webmarks' && operation === 'open-external') {
      if (typeof message.url !== 'string') throw new Error('Invalid bookmark URL.');
      const url = new URL(message.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Invalid bookmark URL.');
      }
      return dialog('Open bookmark', async ({ body }) => {
        const link = document.createElement('a');
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = url.href;
        body.append(link);
      });
    }
    if (operation === 'pick-file' && (app === 'sharesome' || app === 'inbox-rs' || app === 'inspektor')) {
      const chosen = await chooseFile(app === 'inspektor', app === 'sharesome');
      if (chosen) {
        allowedFiles.add(chosen);
        if (app !== 'inspektor') await storage(app, { operation: 'grant-file', key: chosen });
      }
      return chosen;
    }
    if (app === 'sharesome' || app === 'inbox-rs') {
      if (!allowedFiles.has(subject) && !await storage(app, { operation: 'check-file', key: subject })) {
        throw new Error('Choose this file first.');
      }
    } else if (app !== 'inspektor' || !allowedFiles.has(subject)) {
      throw new Error('Choose this file first.');
    }
    if (operation === 'describe-file') {
      return files(app === 'sharesome' ? 'share-status' : 'describe', fileId(subject));
    }
    if (operation === 'children' && app === 'inspektor') {
      const items = await files('children', fileId(subject));
      for (const item of items) allowedFiles.add('nextcloud-file:' + item.id);
      return items;
    }
    if (operation === 'open-file' && (app === 'inbox-rs' || app === 'inspektor')) {
      // Use a link with an explicit click in the host to preserve browser
      // navigation restrictions around sandboxed frames.
      return dialog('Open in Nextcloud Files', async ({ body }) => {
        const file = await files('describe', fileId(subject));
        const link = document.createElement('a');
        link.href = OC.generateUrl('/f/' + file.id);
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = file.name;
        body.append(link);
      });
    }
    if (operation === 'share-file' && app === 'sharesome') return shareFile(subject);
    throw new Error('Unsupported file operation.');
  }

  function showStatus(message, failed = false) {
    status.textContent = message;
    status.dataset.state = failed ? 'error' : '';
  }

  function closeApp() {
    active?.port?.close();
    active?.button.setAttribute('aria-pressed', 'false');
    active = undefined;
    container.replaceChildren();
  }

  async function open(button) {
    closeApp();
    const current = { button };
    const allowedFiles = new Set();
    active = current;
    button.setAttribute('aria-pressed', 'true');
    launcher.dataset.open = '';
    back.hidden = false;
    const app = button.dataset.appId;
    const name = button.getAttribute('aria-label');
    showStatus('Opening ' + name + '…');

    try {
      const path = app + '-' + button.dataset.version + '.js';
      const response = await fetch(OC.filePath(appId, 'js/bundles', path), {
        integrity: button.dataset.integrity,
        credentials: 'same-origin',
        redirect: 'error',
      });
      if (!response.ok) throw new Error('The installed app bundle is unavailable.');
      const source = await response.arrayBuffer();
      if (active !== current) return;

      const frame = document.createElement('iframe');
      frame.title = name;
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.src = OC.filePath(appId, 'js', 'sandbox.html');
      frame.addEventListener('load', () => {
        if (active !== current) return;
        const { port1, port2 } = new MessageChannel();
        current.port = port1;
        port1.onmessage = async ({ data }) => {
          if (active !== current || !data) return;
          if (data.ready) {
            showStatus(name + ' is open.');
            return;
          }
          if (data.startupError) {
            showStatus('Could not open ' + name + '.', true);
            return;
          }
          if (!Number.isSafeInteger(data.id)) return;
          try {
            const result = await dispatch(app, data, allowedFiles);
            port1.postMessage({ id: data.id, result });
          } catch (error) {
            port1.postMessage({ id: data.id, error: error.message });
          }
        };
        frame.contentWindow.postMessage({ type: 'unhosted:start', app, source }, '*', [port2, source]);
      }, { once: true });
      container.append(frame);
    } catch (error) {
      if (active === current) showStatus('Could not open ' + name + '. ' + error.message, true);
    }
  }

  back.addEventListener('click', () => {
    const button = active?.button;
    closeApp();
    delete launcher.dataset.open;
    back.hidden = true;
    showStatus(initialStatus);
    button?.focus();
  });

  launcher.querySelectorAll('button[data-app-id]:enabled').forEach(button => {
    button.addEventListener('click', () => void open(button));
  });
})();
