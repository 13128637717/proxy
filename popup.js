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
    const tabSettings = document.getElementById('tabSettings');
    const tabList = document.getElementById('tabList');
    const schemeGroup = document.getElementById('schemeGroup');
    const authSwitch = document.getElementById('authSwitch');
    const authFields = document.getElementById('authFields');
    const refreshBtn = document.getElementById('refreshBtn');
    const proxyListPanel = document.getElementById('proxyListPanel');
    const proxyList = document.getElementById('proxyList');
    const proxyCount = document.getElementById('proxyCount');
    const connectionBar = document.getElementById('connectionBar');
    const connectionText = document.getElementById('connectionText');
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

    function currentEndpointKey() {
        if (state.proxyEnabled !== true || !state.proxySettings) {
            return '';
        }
        return endpointKey(state.proxySettings.ip, state.proxySettings.port, state.proxySettings.scheme);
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
            const row = document.createElement('div');
            row.className = 'proxy-row';
            if (current) {
                row.classList.add('is-current');
                row.setAttribute('aria-current', 'true');
            }

            const dot = document.createElement('span');
            dot.className = current ? 'dot is-on' : 'dot';
            dot.setAttribute('aria-hidden', 'true');

            const main = document.createElement('div');
            main.className = 'row-main';

            const addr = document.createElement('span');
            addr.className = 'addr';
            const label = String(item.ip) + ':' + String(item.port);
            addr.textContent = label;
            addr.title = label;
            main.appendChild(addr);

            const meta = document.createElement('div');
            meta.className = 'row-meta';

            const badge = document.createElement('span');
            badge.className = 'source-badge';
            if (item.source === 'remote') {
                badge.classList.add('is-remote');
                badge.textContent = '接口';
            } else {
                badge.textContent = '本地';
            }
            meta.appendChild(badge);

            if (item.source === 'remote' && item.region) {
                const region = document.createElement('span');
                region.className = 'region';
                region.textContent = item.region;
                meta.appendChild(region);
            }
            main.appendChild(meta);

            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'delete-btn';
            remove.textContent = '删除';
            remove.setAttribute('data-id', item.id);
            remove.setAttribute('aria-label', '删除 ' + label);

            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'use-btn';
            button.textContent = '使用';
            button.setAttribute('data-id', item.id);
            button.setAttribute('aria-label', '使用 ' + label + ' ' + schemeName(item.scheme));

            row.appendChild(dot);
            row.appendChild(main);
            row.appendChild(remove);
            row.appendChild(button);
            proxyList.appendChild(row);
        });
    }

    function renderCombined() {
        const list = state.proxyList.concat(state.remoteList);
        proxyCount.textContent = '共 ' + list.length + ' 个';
        renderList(list);
    }

    function showStored(data, fillFormFromSettings) {
        state.proxyList = Array.isArray(data.proxyList) ? data.proxyList : [];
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
        showStatus('保存失败，请重试', true);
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
                showStatus('保存失败，请重试', true);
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
                ip: entry.ip,
                port: entry.port,
                scheme: entry.scheme,
                auth: entry.auth,
                username: entry.username,
                password: entry.password
            });
        } else {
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
                showStatus('保存失败，请重试', true);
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
        const base = '已连接代理: ' + settings.ip + ':' + settings.port;
        showStatus(base + socksNote(settings) + offlineNote(), false);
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
                    showStatus('已清除代理' + offlineNote(), false);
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
                    showStatus('已清除代理', false);
                });
            } catch (e) {
                showStatus('代理清除失败，请检查浏览器权限或重启浏览器', true);
            }
        });
    }

    function onRefresh() {
        loadFromStorage(false).then(function() {
            fetchRemote();
        });
    }

    function regionText(record) {
        const province = textValue(record.provinceName).trim();
        const node = textValue(record.nodeName).trim();
        const region = textValue(record.regionName).trim();
        if (province) {
            if (node && node !== province) {
                return province + ' · ' + node;
            }
            return province;
        }
        if (region) {
            return region;
        }
        if (node) {
            return node;
        }
        return '';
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
                password: creds.password,
                region: regionText(item)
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

    function fetchRemote() {
        const token = ++fetchToken;
        const config = activeQueryConfig();
        let requestBody;
        try {
            requestBody = JSON.stringify(config.body);
        } catch (e) {
            showStatus('代理列表获取失败', true);
            return Promise.resolve();
        }
        return fetch(config.url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: requestBody
        }).then(function(response) {
            return response.json();
        }).then(function(payload) {
            if (token !== fetchToken) {
                return;
            }
            if (!payload || typeof payload !== 'object' || Array.isArray(payload) || (payload.status !== 0 && payload.status !== '0') || !Array.isArray(payload.data)) {
                showStatus(apiErrorMessage(payload), true);
                return;
            }
            state.remoteList = mapRemote(payload.data, config);
            renderCombined();
            if (statusMessage.classList.contains('is-error')) {
                statusMessage.textContent = '';
                statusMessage.classList.remove('is-error', 'is-ok');
            }
        }, function() {
            if (token !== fetchToken) {
                return;
            }
            showStatus('代理列表获取失败', true);
        });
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
                fetchRemote();
            });
        });
    }

    tabSettings.addEventListener('click', function() {
        tabSettings.setAttribute('aria-selected', 'true');
        tabList.setAttribute('aria-selected', 'false');
        proxyIPInput.focus({ preventScroll: true });
    });

    tabList.addEventListener('click', function() {
        tabList.setAttribute('aria-selected', 'true');
        tabSettings.setAttribute('aria-selected', 'false');
        proxyListPanel.focus({ preventScroll: true });
    });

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

    loadPromise = loadFromStorage(true).then(function() {
        fetchRemote();
    });
});
