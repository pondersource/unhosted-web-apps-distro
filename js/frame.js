const core = 'https://atomicdata.dev/properties/';

window.addEventListener('message', async function start(event) {
  if (event.source !== parent || event.data?.type !== 'unhosted:start' || event.ports.length !== 1) return;
  window.removeEventListener('message', start);

  const { app, source } = event.data;
  const port = event.ports[0];
  const table = 'urn:unhosted:' + app + ':table';
  const rowClass = 'urn:unhosted:' + app + ':row';
  const category = app === 'webmarks' ? 'bookmarks' : app;
  const records = '/' + category + '/records/';
  const root = document.querySelector('#root');

  let next = 0;
  const pending = new Map();
  port.onmessage = ({ data }) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    clearTimeout(request.timeout);
    if (data.error) request.reject(new Error(data.error));
    else request.resolve(data.result);
  };

  function request(operation, fields = {}) {
    return new Promise((resolve, reject) => {
      const id = ++next;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Nextcloud did not confirm the request.'));
      }, 30_000);
      pending.set(id, { resolve, reject, timeout });
      port.postMessage({ id, operation, ...fields });
    });
  }

  function storage(method, path, options = {}) {
    return request('hosted-storage', { method, path, ...options });
  }

  async function listRows() {
    const result = await storage('GET', records, { includeBodies: true });
    return result.body ?? [];
  }

  async function writeRow(id, props, mode) {
    const result = await storage('PUT', records + id, { body: JSON.stringify(props), mode });
    if (result.statusCode === 404) throw new Error('This item no longer exists.');
    return resource({ id, props });
  }

  function connectRemoteStorage(RemoteStorage, modules) {
    const remoteStorage = new RemoteStorage({
      cache: false,
      disableFeatures: ['Authorize', 'Discover', 'Dropbox', 'GoogleDrive'],
      modules,
    });
    const send = async (method, path, body) => {
      const result = await storage(method, path, { body });
      if (![200, 201, 404].includes(result.statusCode) || (result.statusCode === 404 && method === 'PUT')) {
        throw new Error('Nextcloud could not complete the storage request.');
      }
      return result;
    };
    // Install the host transport before rs.js binds the backend methods at startup.
    Object.assign(remoteStorage.remote, {
      connected: true,
      userAddress: 'Nextcloud',
      get: path => send('GET', path),
      put: (path, body) => send('PUT', path, body),
      delete: path => send('DELETE', path),
      getItemURL: async () => undefined,
    });
    remoteStorage.access.claim(category, 'rw');
    return remoteStorage;
  }

  function resource(row) {
    if (!row) return { error: 'This item no longer exists.' };
    const props = { ...row.props, [core + 'parent']: table, [core + 'isA']: [rowClass] };
    return {
      subject: row.id,
      props,
      get title() { return props[core + 'name']; },
      get: property => props[property],
      set(property, value) { props[property] = value; },
      save: () => writeRow(row.id, props, 'update'),
      destroy: async () => { await storage('DELETE', records + row.id); },
    };
  }

  const isFile = subject => typeof subject === 'string' && subject.startsWith('nextcloud-file:');
  function fileResource(file) {
    const fileSubject = 'nextcloud-file:' + file.id;
    const props = {
      [core + 'isA']: ['https://atomicdata.dev/classes/' + (file.folder ? 'Folder' : 'File')],
      [core + 'name']: file.name,
      [core + 'filename']: file.name,
      [core + 'parent']: file.parent === null ? undefined : 'nextcloud-file:' + file.parent,
      [core + 'mimetype']: file.mime,
      [core + 'filesize']: file.size,
      [core + 'lastModified']: file.modified,
      [core + 'read']: file.publicUrl ? ['https://atomicdata.dev/agents/publicAgent'] : [],
    };
    return { subject: file.publicUrl || fileSubject, title: file.name, props, get: key => props[key] };
  }

  const store = {
    remoteStorage: { connect: connectRemoteStorage },
    getData: async () => ({ table, rowClass }),
    async query({ property, value, page = 0, pageSize = 500 }) {
      if (app === 'inspektor' && property === core + 'parent' && isFile(value)) {
        const subjects = (await request('children', { subject: value })).map(file => 'nextcloud-file:' + file.id);
        return subjects.slice(page * pageSize, (page + 1) * pageSize);
      }
      return (await listRows())
        .map(resource)
        .filter(row => row.get(property) === value || (Array.isArray(row.get(property)) && row.get(property).includes(value)))
        .slice(page * pageSize, (page + 1) * pageSize)
        .map(row => row.subject);
    },
    async getMany(subjects) {
      if (!subjects.some(isFile)) {
        const rows = new Map((await listRows()).map(row => [row.id, row]));
        return subjects.map(subject => resource(rows.get(subject)));
      }
      return Promise.all(subjects.map(async subject => {
        try {
          return await store.getResource(subject);
        } catch (error) {
          return { subject, error: error.message };
        }
      }));
    },
    async getResource(subject) {
      if (isFile(subject)) return fileResource(await request('describe-file', { subject }));
      const result = await storage('GET', records + subject);
      if (result.statusCode === 404) throw new Error('This item no longer exists.');
      return resource({ id: subject, props: JSON.parse(result.body) });
    },
    async newResource({ parent: requestedParent, isA, propVals }) {
      if (requestedParent !== table || !isA?.includes(rowClass)) throw new Error('Invalid app table.');
      const id = crypto.randomUUID().replaceAll('-', '');
      return writeRow(id, propVals, 'create');
    },
  };

  if (app === 'webmarks') {
    store.ui = { openExternal: url => request('open-external', { url }) };
  } else if (app === 'sharesome' || app === 'inbox-rs') {
    store.ui = { pickFile: () => request('pick-file') };
    if (app === 'sharesome') store.ui.share = subject => request('share-file', { subject });
    if (app === 'inbox-rs') store.ui.openResource = subject => request('open-file', { subject });
  } else if (app === 'inspektor') {
    store.ui = {
      pickResource: () => request('pick-file'),
      openResource: subject => request('open-file', { subject }),
    };
  }

  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const { view } = await import(url);
    await view({ root, store });
    // The upstream bundles refer to the Atomic UI in these button labels.
    const labels = new Map([
      ['Open resource in Atomic', 'Open in Nextcloud Files'],
      ['Open attachment in Atomic', 'Open attachment in Nextcloud Files'],
      ['Choose a file, then set Public access to Read if anyone with the link should be able to open it.',
        'Choose a file, then create a public link if anyone with the link should be able to open it.'],
    ]);
    if (store.ui) {
      function updateLabels() {
        for (const element of root.querySelectorAll('button, p')) {
          if (labels.has(element.textContent)) element.textContent = labels.get(element.textContent);
        }
      }
      updateLabels();
      new MutationObserver(updateLabels).observe(root, { subtree: true, childList: true });
    }
    port.postMessage({ ready: true });
  } catch (error) {
    root.textContent = 'Could not open this app.';
    port.postMessage({ startupError: error.message });
  } finally {
    URL.revokeObjectURL(url);
  }
});
