document.addEventListener('DOMContentLoaded', function() {
    const DEFAULT_PORT = '41128';
    const SCHEMES = ['http', 'https', 'socks5'];

    const proxyIPInput = document.getElementById('proxyIP');
    const proxyPortInput = document.getElementById('proxyPort');
    const proxyUsernameInput = document.getElementById('proxyUsername');
    const proxyPasswordInput = document.getElementById('proxyPassword');
    const saveBtn = document.getElementById('saveBtn');
    const statusMessage = document.getElementById('statusMessage');
    const togglePasswordBtn = document.getElementById('togglePassword');
    const schemeGroup = document.getElementById('schemeGroup');
    const authSwitch = document.getElementById('authSwitch');
    const authFields = document.getElementById('authFields');
    const refreshBtn = document.getElementById('refreshBtn');
    const refreshLabel = document.getElementById('refreshLabel');
    const proxyList = document.getElementById('proxyList');
    const proxyCount = document.getElementById('proxyCount');
    const connectionBar = document.getElementById('connectionBar');
    const connectionText = document.getElementById('connectionText');
    const connectionLatency = document.getElementById('connectionLatency');
    const connectionSplit = document.getElementById('connectionSplit');
    const connectionLatencyText = document.getElementById('connectionLatencyText');
    const clearBtn = document.getElementById('clearBtn');
    const settingsGear = document.getElementById('settingsGear');
    const settingsLayer = document.getElementById('settingsLayer');
    const settingsBackdrop = document.getElementById('settingsBackdrop');
    const queryUrlInput = document.getElementById('queryUrl');
    const queryBodyInput = document.getElementById('queryBody');
    const queryPortInput = document.getElementById('queryPort');
    const queryUsernameInput = document.getElementById('queryUsername');
    const queryPasswordInput = document.getElementById('queryPassword');
    const settingsError = document.getElementById('settingsError');
    const settingsCancel = document.getElementById('settingsCancel');
    const settingsSave = document.getElementById('settingsSave');

    const DEFAULT_QUERY_URL = 'https://dep.kungeek.com/agent/proxy/api/instance/query/page';

    const memoryStore = {
        proxyList: [],
        proxySettings: null,
        proxyEnabled: false,
        proxyQueryConfig: null
    };

    const state = {
        proxyList: [],
        remoteList: [],
        proxySettings: null,
        proxyEnabled: false,
        queryConfig: null
    };

    let loaded = false;
    let loadPromise = Promise.resolve();
    let fetchToken = 0;
    let storageFailure = 'read';
    let testing = false;
    let testGeneration = 0;
    let testChain = Promise.resolve();
    let remotePending = false;
    let outstandingCount = 0;
    let reloadToken = 0;
    let queuedKeys = Object.create(null);
    const testResults = Object.create(null);

    function storageAvailable() {
        try {
            return typeof chrome !== 'undefined' && !!chrome.storage && !!chrome.storage.local;
        } catch (e) {
            return false;
        }
    }

    function runtimeAvailable() {
        try {
            return typeof chrome !== 'undefined' && !!chrome.runtime && typeof chrome.runtime.sendMessage === 'function';
        } catch (e) {
            return false;
        }
    }

    function storageGet(keys) {
        return new Promise(function(resolve) {
            if (!storageAvailable()) {
                const result = {};
                keys.forEach(function(key) {
                    result[key] = memoryStore[key];
                });
                resolve({ ok: true, data: result });
                return;
            }
            try {
                chrome.storage.local.get(keys, function(result) {
                    if (chrome.runtime.lastError) {
                        resolve({ ok: false, data: null });
                        return;
                    }
                    resolve({ ok: true, data: result || {} });
                });
            } catch (e) {
                resolve({ ok: false, data: null });
            }
        });
    }

    function storageSet(partial) {
        return new Promise(function(resolve) {
            if (!storageAvailable()) {
                Object.keys(partial).forEach(function(key) {
                    memoryStore[key] = partial[key];
                });
                resolve(true);
                return;
            }
            try {
                chrome.storage.local.set(partial, function() {
                    if (chrome.runtime.lastError) {
                        resolve(false);
                        return;
                    }
                    resolve(true);
                });
            } catch (e) {
                resolve(false);
            }
        });
    }

    function createId() {
        try {
            if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
                return crypto.randomUUID();
            }
        } catch (e) {
            // 非安全上下文没有 randomUUID，改用时间戳
        }
        return Date.now().toString(36) + Math.random().toString(36).slice(2);
    }

    function normalizeScheme(scheme) {
        return SCHEMES.indexOf(scheme) === -1 ? 'http' : scheme;
    }

    function schemeName(scheme) {
        if (scheme === 'https') {
            return 'HTTPS';
        }
        if (scheme === 'socks5') {
            return 'SOCKS5';
        }
        return 'HTTP';
    }

    function canonicalPort(value) {
        if (value == null) {
            return null;
        }
        const text = String(value).trim();
        if (!/^\d+$/.test(text)) {
            return null;
        }
        const port = parseInt(text, 10);
        if (port < 1 || port > 65535) {
            return null;
        }
        return String(port);
    }

    function textValue(value) {
        return value == null ? '' : String(value);
    }

    function defaultQueryConfig() {
        return {
            url: DEFAULT_QUERY_URL,
            body: {
                pageNum: 1,
                pageSize: 100,
                likeIp: ''
            },
            port: DEFAULT_PORT,
            username: '',
            password: ''
        };
    }

    function isHttpUrl(value) {
        try {
            const parsed = new URL(value);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch (e) {
            return false;
        }
    }

    function usableHost(ip) {
        return ip !== '' && !/\s/.test(ip) && ip.indexOf('/') === -1 && ip.indexOf('\\') === -1 && ip.indexOf('://') === -1;
    }

    function normalizeQueryConfig(raw) {
        const defaults = defaultQueryConfig();
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            return defaults;
        }
        const url = textValue(raw.url).trim();
        if (!isHttpUrl(url)) {
            return defaults;
        }
        if (!raw.body || typeof raw.body !== 'object' || Array.isArray(raw.body)) {
            return defaults;
        }
        const portText = raw.port == null ? '' : String(raw.port).trim();
        const port = portText === '' ? DEFAULT_PORT : canonicalPort(portText);
        if (!port) {
            return defaults;
        }
        const username = textValue(raw.username).trim();
        const password = textValue(raw.password);
        if ((username === '') !== (password.trim() === '')) {
            return defaults;
        }
        return {
            url: url,
            body: raw.body,
            port: port,
            username: username,
            password: password.trim() === '' ? '' : password
        };
    }

    function activeQueryConfig() {
        return state.queryConfig || defaultQueryConfig();
    }

    function credsFrom(config) {
        const port = canonicalPort(config.port) || DEFAULT_PORT;
        const username = textValue(config.username).trim();
        const password = textValue(config.password);
        const auth = username !== '' && password !== '';
        return {
            port: port,
            scheme: 'http',
            auth: auth,
            username: auth ? username : '',
            password: auth ? password : ''
        };
    }

    function showStatus(message, isError) {
        statusMessage.textContent = message;
        statusMessage.classList.toggle('is-error', isError);
        statusMessage.classList.toggle('is-ok', !isError);
    }

    function showOptionalNote(note) {
        const text = String(note || '').replace(/^。/, '');
        if (text) {
            showStatus(text, false);
            return;
        }
        statusMessage.textContent = '';
        statusMessage.classList.remove('is-error', 'is-ok');
    }

    function storageFailureMessage() {
        if (storageFailure === 'write') {
            return '保存失败，请重试';
        }
        return '读取失败，请重试';
    }

    function setScheme(scheme) {
        const next = normalizeScheme(scheme);
        schemeGroup.querySelectorAll('[data-scheme]').forEach(function(button) {
            button.setAttribute('aria-checked', button.getAttribute('data-scheme') === next ? 'true' : 'false');
        });
    }

    function currentScheme() {
        const selected = schemeGroup.querySelector('[aria-checked="true"]');
        return normalizeScheme(selected ? selected.getAttribute('data-scheme') : 'http');
    }

    function setAuth(on) {
        authSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
        authFields.hidden = !on;
    }

    function authEnabled() {
        return authSwitch.getAttribute('aria-checked') === 'true';
    }

    function fillForm(settings) {
        proxyIPInput.value = textValue(settings.ip);
        proxyPortInput.value = settings.port == null || settings.port === '' ? '' : String(settings.port);
        setScheme(settings.scheme);
        proxyUsernameInput.value = textValue(settings.username);
        proxyPasswordInput.value = textValue(settings.password);
        if (typeof settings.auth === 'boolean') {
            setAuth(settings.auth);
        } else {
            setAuth(proxyUsernameInput.value !== '' || proxyPasswordInput.value !== '');
        }
    }

    function readForm() {
        const ip = proxyIPInput.value.trim();
        if (!ip || /\s/.test(ip) || ip.indexOf('/') !== -1 || ip.indexOf('\\') !== -1 || ip.indexOf('://') !== -1) {
            return { ok: false, message: '请输入代理 IP 或域名' };
        }
        const portText = proxyPortInput.value.trim();
        let port = DEFAULT_PORT;
        if (portText) {
            port = canonicalPort(portText);
            if (!port) {
                return { ok: false, message: '端口须为 1–65535 的整数' };
            }
        }
        const auth = authEnabled();
        const username = proxyUsernameInput.value.trim();
        const password = proxyPasswordInput.value;
        if (auth && (username === '' || password === '')) {
            return { ok: false, message: '请输入用户名和密码' };
        }
        return {
            ok: true,
            value: {
                ip: ip,
                port: port,
                scheme: currentScheme(),
                auth: auth,
                username: username,
                password: password
            }
        };
    }

    function applyNormalizedToForm(value) {
        proxyIPInput.value = value.ip;
        proxyPortInput.value = value.port;
        proxyUsernameInput.value = value.username;
    }

    function setConnection(on, ip, port) {
        if (on) {
            connectionBar.classList.add('is-connected');
            connectionText.textContent = '已连接代理: ' + ip + ':' + port;
        } else {
            connectionBar.classList.remove('is-connected');
            connectionText.textContent = '未连接代理';
        }
    }

    function updateConnectionFromState() {
        const settings = state.proxySettings;
        const ip = settings && settings.ip != null ? String(settings.ip).trim() : '';
        const port = settings ? canonicalPort(settings.port) : null;
        if (state.proxyEnabled === true && ip && port) {
            setConnection(true, ip, port);
        } else {
            setConnection(false);
        }
        renderCombined();
    }

    function endpointKey(ip, port, scheme) {
        const host = textValue(ip).trim().toLowerCase();
        const normalizedPort = canonicalPort(port);
        if (!host || !normalizedPort) {
            return '';
        }
        return host + '\n' + normalizedPort + '\n' + normalizeScheme(scheme);
    }

    function resultKey(item) {
        const endpoint = endpointKey(item.ip, item.port, item.scheme);
        if (!endpoint) {
            return '';
        }
        return (item.source === 'remote' ? 'remote' : 'local') + '\n' + endpoint;
    }

    function putTest(item, record) {
        const key = resultKey(item);
        if (key) {
            testResults[key] = record;
        }
        const endpoint = endpointKey(item.ip, item.port, item.scheme);
        if (endpoint) {
            testResults[endpoint] = record;
        }
        return key;
    }

    function currentEndpointKey() {
        if (state.proxyEnabled !== true || !state.proxySettings) {
            return '';
        }
        return endpointKey(state.proxySettings.ip, state.proxySettings.port, state.proxySettings.scheme);
    }

    const ROW_ICONS = {
        trash: '<path d="M3.2 4.4h9.6"/><path d="M6.1 4.3V3.1h3.8v1.2"/><path d="M4.3 4.4l.55 8.3h6.3l.55-8.3"/><path d="M6.7 6.6v3.8"/><path d="M9.3 6.6v3.8"/>',
        chart: '<path d="M3 12.6V8.4"/><path d="M6.5 12.6V5.2"/><path d="M10 12.6V7"/><path d="M13.2 12.6V3.2"/>',
        plane: '<path d="M1.8 8.15 14.2 2.2 9.55 13.85 7.65 8.7 1.8 8.15z"/><path d="M7.65 8.7 14.2 2.2"/>',
        bolt: '<path fill="currentColor" stroke="none" d="M9.2 1.3 3.4 8.7h3.4l-.8 6 6.1-7.8H8.7l.5-5.6z"/>',
        globe: '<circle cx="8" cy="8" r="5.25"/><path d="M2.75 8h10.5"/><path d="M8 2.75c1.55 1.65 2.35 3.35 2.35 5.25S9.55 11.6 8 13.25C6.45 11.6 5.65 9.9 5.65 8S6.45 4.4 8 2.75z"/>',
        check: '<path d="M3.2 8.15 6.35 11.2 12.8 4.7"/>'
    };

    function rowIcon(name) {
        const holder = document.createElement('template');
        holder.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + ROW_ICONS[name] + '</svg>';
        return holder.content.firstChild;
    }

    function rowTone(current, testRecord) {
        if (current) {
            return { tone: 'on', badge: '已连接' };
        }
        if (testRecord && testRecord.kind === 'err') {
            return { tone: 'off', badge: '离线' };
        }
        if (testRecord && testRecord.kind === 'run') {
            return { tone: 'run', badge: '测试中' };
        }
        if (testRecord && testRecord.kind === 'ok') {
            return { tone: 'idle', badge: '空闲' };
        }
        return { tone: 'idle', badge: '空闲', dot: 'off' };
    }

    function keptRegion(key) {
        const previous = testResults[key];
        return previous && typeof previous.region === 'string' ? previous.region : '';
    }

    function labeledButton(className, iconName, text) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        button.appendChild(rowIcon(iconName));
        button.appendChild(document.createTextNode(text));
        return button;
    }

    function probeLine(testRecord, item) {
        const testLine = document.createElement('div');
        if (testRecord && testRecord.kind === 'run') {
            testLine.className = 'test-result is-run';
            const mark = document.createElement('span');
            mark.className = 'mark';
            mark.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.className = 'ms';
            label.textContent = '测试中';
            testLine.appendChild(mark);
            testLine.appendChild(label);
            return testLine;
        }
        if (testRecord && testRecord.kind === 'ok') {
            testLine.className = 'test-result ' + latencyClass(testRecord.ms);
            const bolt = rowIcon('bolt');
            bolt.setAttribute('class', 'bolt');
            const ms = document.createElement('span');
            ms.className = 'ms';
            ms.textContent = testRecord.ms + ' ms';
            testLine.appendChild(bolt);
            testLine.appendChild(ms);
            if (testRecord.ip) {
                const exit = document.createElement('span');
                exit.className = 'exit';
                exit.textContent = '| ' + testRecord.ip;
                testLine.appendChild(exit);
            }
            return testLine;
        }
        testLine.className = 'test-result is-muted';
        if (testRecord && testRecord.error) {
            testLine.title = testRecord.error;
        }
        const mark = document.createElement('span');
        mark.className = 'mark';
        mark.setAttribute('aria-hidden', 'true');
        const ms = document.createElement('span');
        ms.className = 'ms';
        ms.textContent = '--';
        const exit = document.createElement('span');
        exit.className = 'exit';
        exit.textContent = '| ' + item.ip;
        testLine.appendChild(mark);
        testLine.appendChild(ms);
        testLine.appendChild(exit);
        return testLine;
    }

    function renderList(list) {
        proxyList.replaceChildren();
        if (!list.length) {
            const empty = document.createElement('p');
            empty.className = 'empty';
            empty.textContent = '还没有保存的代理，请先在左侧保存设置';
            proxyList.appendChild(empty);
            return;
        }
        const activeKey = currentEndpointKey();
        list.forEach(function(item) {
            const current = activeKey !== '' && endpointKey(item.ip, item.port, item.scheme) === activeKey;
            const testKey = resultKey(item);
            const testRecord = testKey ? testResults[testKey] : null;
            const tone = rowTone(current, testRecord);
            const kind = item.source === 'remote' ? 'remote' : 'local';
            const label = String(item.ip) + ':' + String(item.port);

            const row = document.createElement('div');
            row.className = 'proxy-row is-' + tone.tone;
            if (current) {
                row.setAttribute('aria-current', 'true');
            }

            const top = document.createElement('div');
            top.className = 'row-top';

            const dot = document.createElement('span');
            dot.className = 'dot is-' + (tone.dot || tone.tone);
            dot.setAttribute('aria-hidden', 'true');

            const addr = document.createElement('span');
            addr.className = 'addr';
            addr.textContent = label;
            addr.title = label;

            const badge = document.createElement('span');
            badge.className = 'state-badge is-' + tone.tone;
            if (tone.tone === 'on') {
                badge.appendChild(rowIcon('check'));
            }
            badge.appendChild(document.createTextNode(tone.badge));

            const source = document.createElement('span');
            source.className = 'source-tag is-' + kind;
            source.textContent = kind === 'remote' ? '接口' : '本地';

            top.appendChild(dot);
            top.appendChild(addr);
            top.appendChild(source);
            top.appendChild(badge);
            row.appendChild(top);

            if (testRecord && testRecord.region) {
                const sub = document.createElement('div');
                sub.className = 'row-sub';
                const region = document.createElement('span');
                region.className = 'region';
                region.appendChild(rowIcon('globe'));
                region.appendChild(document.createTextNode(testRecord.region));
                sub.appendChild(region);
                row.appendChild(sub);
            }

            const foot = document.createElement('div');
            foot.className = 'row-foot';
            foot.appendChild(probeLine(testRecord, item));

            const actions = document.createElement('div');
            actions.className = 'row-actions';

            const remove = labeledButton('delete-btn', 'trash', '删除');
            remove.setAttribute('data-id', item.id);
            remove.setAttribute('aria-label', '删除 ' + label);

            const testButton = labeledButton('test-btn', 'chart', '测试');
            testButton.setAttribute('data-id', item.id);
            testButton.disabled = testing;

            const button = labeledButton('use-btn', 'plane', '使用');
            button.setAttribute('data-id', item.id);
            button.setAttribute('aria-label', '使用 ' + label + ' ' + schemeName(item.scheme));

            actions.appendChild(remove);
            actions.appendChild(testButton);
            actions.appendChild(button);
            foot.appendChild(actions);
            row.appendChild(foot);
            proxyList.appendChild(row);
        });
    }

    function syncConnectionDetail() {
        const key = currentEndpointKey();
        const record = key ? testResults[key] : null;
        connectionLatency.classList.remove('is-error');
        if (!record) {
            connectionLatency.hidden = true;
            connectionSplit.hidden = true;
            connectionLatencyText.textContent = '';
            return;
        }
        connectionLatency.hidden = false;
        connectionSplit.hidden = false;
        if (record.kind === 'ok') {
            connectionLatencyText.textContent = '连接正常，延迟：' + record.ms + ' ms';
            return;
        }
        if (record.kind === 'err') {
            connectionLatency.classList.add('is-error');
            connectionLatencyText.textContent = '连接异常';
            return;
        }
        connectionLatencyText.textContent = '正在测试';
    }

    function renderCombined() {
        const list = state.proxyList.concat(state.remoteList);
        proxyCount.textContent = '共 ' + list.length + ' 个';
        renderList(list);
        syncConnectionDetail();
    }

    function withLocalSource(list) {
        if (!Array.isArray(list)) {
            return [];
        }
        return list.map(function(item) {
            if (!item || typeof item !== 'object' || item.source === 'local') {
                return item;
            }
            const copy = Object.assign({}, item);
            copy.source = 'local';
            return copy;
        });
    }

    function showStored(data, fillFormFromSettings) {
        state.proxyList = withLocalSource(data.proxyList);
        state.proxySettings = data.proxySettings == null ? null : data.proxySettings;
        state.proxyEnabled = data.proxyEnabled === true;
        state.queryConfig = normalizeQueryConfig(data.proxyQueryConfig);
        loaded = true;
        updateConnectionFromState();
        if (fillFormFromSettings && state.proxySettings) {
            fillForm(state.proxySettings);
        }
    }

    function patchedSettings(settings, authValue) {
        if (!settings || typeof settings !== 'object') {
            return null;
        }
        const lacksScheme = !Object.prototype.hasOwnProperty.call(settings, 'scheme') || settings.scheme == null;
        const authNotBool = typeof settings.auth !== 'boolean';
        if (!lacksScheme && !authNotBool) {
            return null;
        }
        const next = Object.assign({}, settings);
        if (lacksScheme) {
            next.scheme = 'http';
        }
        if (authNotBool) {
            next.auth = authValue;
        }
        return next;
    }

    function keepFormOnFailedWrite(data, fillFormFromSettings) {
        storageFailure = 'write';
        showStatus(storageFailureMessage(), true);
        state.proxySettings = data.proxySettings == null ? null : data.proxySettings;
        state.proxyEnabled = data.proxyEnabled === true;
        updateConnectionFromState();
        if (fillFormFromSettings && state.proxySettings) {
            fillForm(state.proxySettings);
        }
    }

    function migrate(data, fillFormFromSettings) {
        const settings = data.proxySettings && typeof data.proxySettings === 'object' ? data.proxySettings : null;
        const ip = settings && settings.ip != null ? String(settings.ip).trim() : '';
        if (!ip) {
            return storageSet({ proxyList: [] }).then(function(ok) {
                if (!ok) {
                    keepFormOnFailedWrite(data, fillFormFromSettings);
                    return;
                }
                data.proxyList = [];
                showStored(data, fillFormFromSettings);
            });
        }
        const username = textValue(settings.username);
        const password = textValue(settings.password);
        const auth = username !== '' || password !== '';
        const entry = {
            id: createId(),
            source: 'local',
            ip: ip,
            port: canonicalPort(settings.port) || DEFAULT_PORT,
            scheme: 'http',
            auth: auth,
            username: username,
            password: password
        };
        const patch = { proxyList: [entry] };
        const nextSettings = patchedSettings(settings, auth);
        if (nextSettings) {
            patch.proxySettings = nextSettings;
            data.proxySettings = nextSettings;
        }
        return storageSet(patch).then(function(ok) {
            if (!ok) {
                keepFormOnFailedWrite(data, fillFormFromSettings);
                return;
            }
            data.proxyList = patch.proxyList;
            showStored(data, fillFormFromSettings);
        });
    }

    function absorb(data, fillFormFromSettings) {
        if (!Array.isArray(data.proxyList)) {
            return migrate(data, fillFormFromSettings);
        }
        showStored(data, fillFormFromSettings);
        return Promise.resolve();
    }

    function loadFromStorage(fillFormFromSettings) {
        return storageGet(['proxyList', 'proxySettings', 'proxyEnabled', 'proxyQueryConfig']).then(function(result) {
            if (!result.ok) {
                storageFailure = 'read';
                showStatus(storageFailureMessage(), true);
                return;
            }
            return absorb(result.data, fillFormFromSettings);
        });
    }

    function cloneList(list) {
        return list.map(function(item) {
            return Object.assign({}, item);
        });
    }

    function upsert(list, entry) {
        let index = -1;
        for (let i = 0; i < list.length; i++) {
            const item = list[i];
            const itemIp = textValue(item.ip).trim().toLowerCase();
            if (itemIp === entry.ip.toLowerCase() && canonicalPort(item.port) === entry.port && item.scheme === entry.scheme) {
                index = i;
                break;
            }
        }
        if (index === -1) {
            list.push({
                id: createId(),
                source: 'local',
                ip: entry.ip,
                port: entry.port,
                scheme: entry.scheme,
                auth: entry.auth,
                username: entry.username,
                password: entry.password
            });
        } else {
            list[index].source = 'local';
            list[index].ip = entry.ip;
            list[index].port = entry.port;
            list[index].auth = entry.auth;
            list[index].username = entry.username;
            list[index].password = entry.password;
        }
        return list;
    }

    function socksNote(value) {
        if (value.scheme === 'socks5' && value.auth) {
            return '。浏览器可能无法完成 SOCKS 账号认证';
        }
        return '';
    }

    function offlineNote() {
        return runtimeAvailable() ? '' : '。当前页面没有扩展接口，不会修改浏览器代理';
    }

    function whenLoaded() {
        return loadPromise.then(function() {
            if (!loaded) {
                showStatus(storageFailureMessage(), true);
                return false;
            }
            return true;
        });
    }

    function onSave() {
        const result = readForm();
        if (!result.ok) {
            showStatus(result.message, true);
            return;
        }
        whenLoaded().then(function(ok) {
            if (!ok) {
                return;
            }
            applyNormalizedToForm(result.value);
            const nextList = upsert(cloneList(state.proxyList), result.value);
            storageSet({ proxyList: nextList }).then(function(saved) {
                if (!saved) {
                    showStatus('保存失败，请重试', true);
                    return;
                }
                state.proxyList = nextList;
                renderCombined();
                showStatus('已保存到列表' + socksNote(result.value), false);
            });
        });
    }

    function findProxy(id) {
        const lists = [state.proxyList, state.remoteList];
        for (let n = 0; n < lists.length; n++) {
            const list = lists[n];
            for (let i = 0; i < list.length; i++) {
                if (list[i].id === id) {
                    return list[i];
                }
            }
        }
        return null;
    }

    function settingsFrom(value) {
        return {
            ip: value.ip,
            port: value.port,
            scheme: value.scheme,
            auth: value.auth,
            username: value.username,
            password: value.password
        };
    }

    function finishUse(settings) {
        showOptionalNote(socksNote(settings) + offlineNote());
        updateConnectionFromState();
    }

    function useProxy(item) {
        fillForm(item);
        const result = readForm();
        if (!result.ok) {
            showStatus(result.message, true);
            return;
        }
        whenLoaded().then(function(ok) {
            if (!ok) {
                return;
            }
            applyNormalizedToForm(result.value);
            const settings = settingsFrom(result.value);
            if (!runtimeAvailable()) {
                storageSet({ proxySettings: settings, proxyEnabled: true }).then(function(saved) {
                    if (!saved) {
                        showStatus('保存失败，请重试', true);
                        return;
                    }
                    state.proxySettings = settings;
                    state.proxyEnabled = true;
                    finishUse(settings);
                });
                return;
            }
            try {
                chrome.runtime.sendMessage({
                    action: 'enableProxy',
                    proxySettings: settings
                }, function(response) {
                    let runtimeError = null;
                    try {
                        runtimeError = chrome.runtime.lastError;
                    } catch (e) {
                        runtimeError = e;
                    }
                    if (runtimeError || !response || response.success !== true) {
                        const detail = !runtimeError && response && response.error ? response.error : '';
                        showStatus(detail ? '代理启用失败: ' + detail : '代理启用失败', true);
                        return;
                    }
                    state.proxySettings = settings;
                    state.proxyEnabled = true;
                    finishUse(settings);
                });
            } catch (e) {
                showStatus('代理启用失败', true);
            }
        });
    }

    function onClear() {
        whenLoaded().then(function(ok) {
            if (!ok) {
                return;
            }
            if (!runtimeAvailable()) {
                storageSet({ proxyEnabled: false }).then(function(saved) {
                    if (!saved) {
                        showStatus('保存失败，请重试', true);
                        return;
                    }
                    state.proxyEnabled = false;
                    updateConnectionFromState();
                    showOptionalNote(offlineNote());
                });
                return;
            }
            try {
                chrome.runtime.sendMessage({ action: 'disableProxy' }, function(response) {
                    let runtimeError = null;
                    try {
                        runtimeError = chrome.runtime.lastError;
                    } catch (e) {
                        runtimeError = e;
                    }
                    if (runtimeError || !response || response.success !== true) {
                        const detail = response && response.error ? response.error : '';
                        showStatus(
                            detail ? '代理清除失败: ' + detail : '代理清除失败，请检查浏览器权限或重启浏览器',
                            true
                        );
                        return;
                    }
                    state.proxyEnabled = false;
                    updateConnectionFromState();
                    showOptionalNote(offlineNote());
                });
            } catch (e) {
                showStatus('代理清除失败，请检查浏览器权限或重启浏览器', true);
            }
        });
    }

    function startListLoad(fillFormFromSettings) {
        const reload = ++reloadToken;
        const generation = openTestCycle(true);
        return loadFromStorage(fillFormFromSettings).then(function() {
            if (reload !== reloadToken) {
                return;
            }
            if (loaded) {
                queueAutoItems(state.proxyList, generation);
            }
            fetchRemote(generation);
        });
    }

    function onRefresh() {
        startListLoad(false);
    }

    function mapRemote(records, config) {
        const creds = credsFrom(config);
        const seen = Object.create(null);
        const list = [];
        records.forEach(function(item, index) {
            if (!item || typeof item !== 'object') {
                return;
            }
            const ip = textValue(item.instanceIp).trim();
            if (!usableHost(ip)) {
                return;
            }
            let rawId = item.id == null ? '' : String(item.id).trim();
            if (!rawId) {
                rawId = ip + '-' + index;
            }
            let id = 'remote:' + rawId;
            if (seen[id]) {
                id = id + ':' + index;
            }
            seen[id] = true;
            list.push({
                id: id,
                source: 'remote',
                ip: ip,
                port: creds.port,
                scheme: creds.scheme,
                auth: creds.auth,
                username: creds.username,
                password: creds.password
            });
        });
        return list;
    }

    function applyRemoteCreds(config) {
        const creds = credsFrom(config);
        state.remoteList = state.remoteList.map(function(item) {
            return Object.assign({}, item, creds);
        });
    }

    function apiErrorMessage(payload) {
        if (payload && typeof payload === 'object' && !Array.isArray(payload) && textValue(payload.message).trim()) {
            return textValue(payload.message).trim();
        }
        return '代理列表获取失败';
    }

    function fetchRemote(generation) {
        const config = activeQueryConfig();
        let requestBody;
        try {
            requestBody = JSON.stringify(config.body);
        } catch (e) {
            showStatus('代理列表获取失败', true);
            markRemoteSettled(generation);
            return Promise.resolve();
        }
        const token = ++fetchToken;
        refreshBtn.disabled = true;
        refreshLabel.textContent = '加载中';
        const controller = new AbortController();
        const timer = setTimeout(function() {
            controller.abort();
        }, 15000);
        function settle() {
            clearTimeout(timer);
            if (token !== fetchToken) {
                return;
            }
            refreshBtn.disabled = false;
            refreshLabel.textContent = '刷新';
        }
        function currentReply() {
            return token === fetchToken && generation === testGeneration;
        }
        let request;
        try {
            request = fetch(config.url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: requestBody,
                signal: controller.signal
            });
        } catch (e) {
            showStatus('代理列表获取失败', true);
            markRemoteSettled(generation);
            settle();
            return Promise.resolve();
        }
        return request.then(function(response) {
            return response.text().then(function(text) {
                return { response: response, text: text };
            });
        }).then(function(result) {
            if (!currentReply()) {
                return;
            }
            let payload = null;
            let parsed = false;
            try {
                payload = JSON.parse(result.text);
                parsed = true;
            } catch (e) {
                parsed = false;
            }
            if (!result.response.ok) {
                if (parsed && payload && typeof payload === 'object' && !Array.isArray(payload) && textValue(payload.message).trim()) {
                    showStatus(apiErrorMessage(payload), true);
                } else {
                    showStatus('代理列表获取失败（HTTP ' + result.response.status + '）', true);
                }
                markRemoteSettled(generation);
                return;
            }
            if (!parsed) {
                showStatus('代理列表获取失败', true);
                markRemoteSettled(generation);
                return;
            }
            if (!payload || typeof payload !== 'object' || Array.isArray(payload) || (payload.status !== 0 && payload.status !== '0') || !Array.isArray(payload.data)) {
                showStatus(apiErrorMessage(payload), true);
                markRemoteSettled(generation);
                return;
            }
            state.remoteList = mapRemote(payload.data, config);
            renderCombined();
            if (statusMessage.classList.contains('is-error')) {
                statusMessage.textContent = '';
                statusMessage.classList.remove('is-error', 'is-ok');
            }
            queueAutoItems(state.remoteList, generation);
            markRemoteSettled(generation);
        }, function(error) {
            if (!currentReply()) {
                return;
            }
            if (error && error.name === 'AbortError') {
                showStatus('代理列表获取超时', true);
            } else {
                showStatus('代理列表获取失败', true);
            }
            markRemoteSettled(generation);
        }).then(settle, settle);
    }

    function testProxyMessage(item) {
        const ip = textValue(item.ip).trim();
        if (!usableHost(ip)) {
            return '请输入代理 IP 或域名';
        }
        if (!canonicalPort(item.port)) {
            return '端口须为 1–65535 的整数';
        }
        if (item.auth === true && (textValue(item.username).trim() === '' || textValue(item.password) === '')) {
            return '请输入用户名和密码';
        }
        return '';
    }

    function latencyClass(ms) {
        if (ms <= 200) {
            return 'is-fast';
        }
        if (ms <= 500) {
            return 'is-mid';
        }
        return 'is-slow';
    }

    function proxySettingsFrom(item) {
        return {
            ip: textValue(item.ip).trim(),
            port: canonicalPort(item.port),
            scheme: item.scheme,
            auth: item.auth,
            username: textValue(item.username),
            password: textValue(item.password)
        };
    }

    function classifyTestResponse(response, runtimeError) {
        if (runtimeError || !response || (response.success !== true && !response.error)) {
            return { kind: 'err', error: '连接失败' };
        }
        if (response.error) {
            return { kind: 'err', error: response.error };
        }
        return {
            kind: 'ok',
            ms: response.ms,
            ip: response.ip,
            region: typeof response.region === 'string' ? response.region : ''
        };
    }

    function rememberTest(item, generation, record) {
        const key = resultKey(item);
        const current = key ? testResults[key] : null;
        if (!current || current.generation !== generation) {
            return;
        }
        if (record.kind !== 'ok' && !record.region && current.region) {
            record.region = current.region;
        }
        record.generation = generation;
        putTest(item, record);
        renderCombined();
    }

    function sendTest(item, generation) {
        return new Promise(function(resolve) {
            if (generation !== testGeneration) {
                resolve();
                return;
            }
            function finish(response, runtimeError) {
                try {
                    rememberTest(item, generation, classifyTestResponse(response, runtimeError));
                } finally {
                    resolve();
                }
            }
            try {
                chrome.runtime.sendMessage({
                    action: 'testProxy',
                    proxySettings: proxySettingsFrom(item)
                }, function(response) {
                    let runtimeError = null;
                    try {
                        runtimeError = chrome.runtime.lastError;
                    } catch (e) {
                        runtimeError = e;
                    }
                    finish(response, runtimeError);
                });
            } catch (e) {
                finish(null, e);
            }
        });
    }

    function enqueueTest(item, generation) {
        if (generation !== testGeneration) {
            return;
        }
        outstandingCount++;
        testChain = testChain.then(function() {
            if (generation !== testGeneration) {
                return;
            }
            return sendTest(item, generation);
        }).then(function() {
            finishOutstanding(generation);
        }, function() {
            finishOutstanding(generation);
        });
    }

    function finishOutstanding(generation) {
        if (generation !== testGeneration) {
            return;
        }
        outstandingCount--;
        if (outstandingCount < 0) {
            outstandingCount = 0;
        }
        if (outstandingCount === 0 && !remotePending) {
            testing = false;
            renderCombined();
        }
    }

    function markRemoteSettled(generation) {
        if (generation !== testGeneration) {
            return;
        }
        remotePending = false;
        if (outstandingCount <= 0) {
            outstandingCount = 0;
            testing = false;
            renderCombined();
        }
    }

    function openTestCycle(waitForRemote) {
        const generation = ++testGeneration;
        remotePending = waitForRemote && runtimeAvailable();
        outstandingCount = 0;
        queuedKeys = Object.create(null);
        if (remotePending) {
            testing = true;
            renderCombined();
        }
        return generation;
    }

    function queueAutoItems(items, generation) {
        if (!runtimeAvailable() || generation !== testGeneration) {
            return;
        }
        const queue = [];
        items.forEach(function(item) {
            if (testProxyMessage(item)) {
                return;
            }
            const key = resultKey(item);
            if (!key || queuedKeys[key]) {
                return;
            }
            queuedKeys[key] = true;
            putTest(item, { kind: 'run', generation: generation, region: keptRegion(key) });
            queue.push(item);
        });
        if (!queue.length) {
            return;
        }
        testing = true;
        renderCombined();
        queue.forEach(function(item) {
            enqueueTest(item, generation);
        });
    }

    function testProxy(item) {
        if (testing) {
            return;
        }
        const invalid = testProxyMessage(item);
        if (invalid) {
            showStatus(invalid, true);
            return;
        }
        if (!runtimeAvailable()) {
            showStatus('当前页面没有扩展接口，无法测试代理', true);
            return;
        }
        const generation = openTestCycle(false);
        testing = true;
        putTest(item, { kind: 'run', generation: generation, region: keptRegion(resultKey(item)) });
        renderCombined();
        enqueueTest(item, generation);
    }

    function deleteProxy(item) {
        if (item.source === 'remote') {
            state.remoteList = state.remoteList.filter(function(row) {
                return row.id !== item.id;
            });
            renderCombined();
            return;
        }
        whenLoaded().then(function(ok) {
            if (!ok) {
                return;
            }
            const next = state.proxyList.filter(function(row) {
                return row.id !== item.id;
            });
            storageSet({ proxyList: next }).then(function(saved) {
                if (!saved) {
                    showStatus('保存失败，请重试', true);
                    return;
                }
                state.proxyList = next;
                renderCombined();
            });
        });
    }

    function openSettings() {
        const config = activeQueryConfig();
        queryUrlInput.value = config.url;
        queryBodyInput.value = JSON.stringify(config.body, null, 2);
        queryPortInput.value = config.port;
        queryUsernameInput.value = config.username;
        queryPasswordInput.value = config.password;
        settingsError.textContent = '';
        settingsLayer.hidden = false;
        queryUrlInput.focus({ preventScroll: true });
    }

    function closeSettings() {
        settingsLayer.hidden = true;
        settingsError.textContent = '';
    }

    function readQueryForm() {
        const url = queryUrlInput.value.trim();
        if (!isHttpUrl(url)) {
            return { ok: false, message: '请输入 http 或 https 接口地址' };
        }
        let body;
        try {
            body = JSON.parse(queryBodyInput.value);
        } catch (e) {
            return { ok: false, message: '请求报文须为 JSON 对象' };
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
            return { ok: false, message: '请求报文须为 JSON 对象' };
        }
        const portText = queryPortInput.value.trim();
        const port = portText === '' ? DEFAULT_PORT : canonicalPort(portText);
        if (!port) {
            return { ok: false, message: '端口须为 1–65535 的整数' };
        }
        const username = queryUsernameInput.value.trim();
        const password = queryPasswordInput.value;
        if ((username === '') !== (password.trim() === '')) {
            return { ok: false, message: '账号和密码需同时填写或同时留空' };
        }
        return {
            ok: true,
            value: {
                url: url,
                body: body,
                port: port,
                username: username,
                password: password.trim() === '' ? '' : password
            }
        };
    }

    function onSettingsSave() {
        const result = readQueryForm();
        if (!result.ok) {
            settingsError.textContent = result.message;
            return;
        }
        whenLoaded().then(function(ok) {
            if (!ok) {
                settingsError.textContent = storageFailureMessage();
                return;
            }
            storageSet({ proxyQueryConfig: result.value }).then(function(saved) {
                if (!saved) {
                    settingsError.textContent = '保存失败，请重试';
                    return;
                }
                state.queryConfig = result.value;
                applyRemoteCreds(result.value);
                renderCombined();
                closeSettings();
                startListLoad(false);
            });
        });
    }

    schemeGroup.addEventListener('click', function(event) {
        const button = event.target.closest('[data-scheme]');
        if (!button || !schemeGroup.contains(button)) {
            return;
        }
        setScheme(button.getAttribute('data-scheme'));
    });

    authSwitch.addEventListener('click', function() {
        setAuth(!authEnabled());
    });

    togglePasswordBtn.addEventListener('click', function() {
        const revealed = proxyPasswordInput.type === 'password';
        proxyPasswordInput.type = revealed ? 'text' : 'password';
        togglePasswordBtn.classList.toggle('is-revealed', revealed);
        togglePasswordBtn.setAttribute('aria-pressed', revealed ? 'true' : 'false');
        togglePasswordBtn.setAttribute('aria-label', revealed ? '隐藏密码' : '显示密码');
    });

    saveBtn.addEventListener('click', onSave);
    clearBtn.addEventListener('click', onClear);
    refreshBtn.addEventListener('click', onRefresh);

    proxyList.addEventListener('click', function(event) {
        const deleteButton = event.target.closest('.delete-btn');
        if (deleteButton && proxyList.contains(deleteButton)) {
            const item = findProxy(deleteButton.getAttribute('data-id'));
            if (item) {
                deleteProxy(item);
            }
            return;
        }
        const testButton = event.target.closest('.test-btn');
        if (testButton && proxyList.contains(testButton)) {
            const item = findProxy(testButton.getAttribute('data-id'));
            if (item) {
                testProxy(item);
            }
            return;
        }
        const button = event.target.closest('.use-btn');
        if (!button || !proxyList.contains(button)) {
            return;
        }
        const item = findProxy(button.getAttribute('data-id'));
        if (item) {
            useProxy(item);
        }
    });

    settingsGear.addEventListener('click', openSettings);
    settingsBackdrop.addEventListener('click', closeSettings);
    settingsCancel.addEventListener('click', closeSettings);
    settingsSave.addEventListener('click', onSettingsSave);

    loadPromise = startListLoad(true);
});
