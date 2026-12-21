//overrides xmlhttprequest to be able to modify responses (the benefit to this over jsonModifiers is that since you're doing it from the response itself, you can use async stuff, and be more explicit)

const functions = require('./functions')

const responseModifiers = []
const requestModifiers = []
const OriginalXMLHttpRequest = window.XMLHttpRequest;
const nativeResponseText = Object.getOwnPropertyDescriptor(OriginalXMLHttpRequest.prototype, 'responseText').get;
const nativeResponse = Object.getOwnPropertyDescriptor(OriginalXMLHttpRequest.prototype, 'response').get;
const nativeReadyState = Object.getOwnPropertyDescriptor(OriginalXMLHttpRequest.prototype, 'readyState').get;
const nativeStatus = Object.getOwnPropertyDescriptor(OriginalXMLHttpRequest.prototype, 'status').get;
const nativeStatusText = Object.getOwnPropertyDescriptor(OriginalXMLHttpRequest.prototype, 'statusText').get;
const nativeResponseURL = Object.getOwnPropertyDescriptor(OriginalXMLHttpRequest.prototype, 'responseURL').get;

// Set at preload time by the opt-in menu module; native XHR is untouched when
// the feature is disabled or the request doesn't qualify.
let menuReplayCache = null;
function setMenuReplayCache(cache) { menuReplayCache = cache; }
function responseHeader(raw, name) {
    const wanted = String(name).trim().toLowerCase()
    const found = String(raw || '').split(/\r?\n/).find(line =>
        line.slice(0, line.indexOf(':')).trim().toLowerCase() === wanted)
    return found ? found.slice(found.indexOf(':') + 1).trim() : null
}

const responseEvents = [ 'readystatechange', 'load', 'loadend' ]

let blocked = false;

function XMLHttpRequest() {
    const xhr = new OriginalXMLHttpRequest()
    const originalOpen = xhr.open;
    const originalSend = xhr.send;
    const originalAddEventListener = xhr.addEventListener;
    const originalRemoveEventListener = xhr.removeEventListener;
    const originalSetRequestHeader = xhr.setRequestHeader;
    const originalGetResponseHeader = xhr.getResponseHeader;
    const originalGetAllResponseHeaders = xhr.getAllResponseHeaders;
    const originalAbort = xhr.abort;

    //per request, reset when the object is reused with open()
    let url = null;
    let method = null;
    let requestHeaders = {};
    let cachedRawText = null;
    let cachedHeaders = '';
    let replaying = false;
    let replayReady = false;
    let replayTimer = null;
    let modification = null; //promise of the response being modified
    let modifiedText = null;
    let outgoingRequestBody = null;
    let request = 0; //increases with every open() so a modification still running from the previous request can't affect the next one

    function modifyResponse() {
        if (!modification) {
            const requestBody = outgoingRequestBody;
            let current = request;
            modification = (async () => {
                if (xhr.responseType !== '' && xhr.responseType !== 'text') return;
                if (xhr.status === 0) return; //aborted or failed, nothing to modify

                let text = replaying ? cachedRawText : nativeResponseText.call(xhr)
                if (!replaying && menuReplayCache && xhr.status === 200) {
                    try {
                        menuReplayCache.put({ url, method, body: requestBody,
                            requestHeaders, responseType: xhr.responseType,
                            text, status: xhr.status,
                            responseHeaders: originalGetAllResponseHeaders.call(xhr) })
                    } catch (err) { console.warn('[VT Instant Menus] Cache store bypassed', err) }
                }

                for (let modifier of responseModifiers) {
                    try {
                        let modified = await modifier(url, text, { requestBody })
                        if (modified === undefined) continue;

                        text = modified;
                    } catch (err) {
                        console.error('an xhr response modifier failed', err)
                    }
                }

                if (current === request) {
                    modifiedText = text;
                }
            })()
        }

        return modification;
    }

    function createWrapper(listener) {
        return async function (event) {
            if (xhr.readyState === 4) {
                let current = request;
                await modifyResponse()
                if (current !== request) return; //reopened while waiting, this event belonged to the previous request
            }

            if (typeof listener === 'function') {
                listener.call(xhr, event)
            } else {
                listener.handleEvent(event)
            }
        };
    }

    const wrappers = Object.fromEntries(responseEvents.map((type) => [ type, new WeakMap() ]))
    function wrap(type, listener) {
        if (!wrappers[type].has(listener)) wrappers[type].set(listener, createWrapper(listener))
        return wrappers[type].get(listener);
    }

    xhr.addEventListener = function (type, listener, options) {
        if (responseEvents.includes(type) && listener) {
            return originalAddEventListener.call(this, type, wrap(type, listener), options);
        }

        return originalAddEventListener.apply(this, arguments);
    }

    xhr.removeEventListener = function (type, listener, options) {
        if (responseEvents.includes(type) && listener) {
            return originalRemoveEventListener.call(this, type, wrappers[type].get(listener) ?? listener, options);
        }

        return originalRemoveEventListener.apply(this, arguments);
    }

    for (let type of responseEvents) {
        let handler = null;
        let wrapper = null;

        Object.defineProperty(xhr, `on${type}`, {
            configurable: true,
            get() {
                return handler;
            },
            set(value) {
                if (wrapper) originalRemoveEventListener.call(xhr, type, wrapper)

                handler = typeof value === 'function' ? value : null;
                wrapper = handler ? createWrapper(handler) : null;

                if (wrapper) originalAddEventListener.call(xhr, type, wrapper)
            }
        })
    }

    for (let [ property, nativeGetter ] of [ [ 'responseText', nativeResponseText ], [ 'response', nativeResponse ] ]) {
        Object.defineProperty(xhr, property, {
            configurable: true,
            get() {
                return modifiedText ?? (replaying && replayReady ? cachedRawText : nativeGetter.call(xhr));
            }
        })
    }

    // Native XMLHttpRequest has no mechanism for completing a request from an
    // in-memory response. On an eligible hit we synthesize only its terminal
    // asynchronous events and expose the cached HTTP status/body/headers. The
    // same async response modifiers and app event listeners still execute.
    for (const [property, nativeGetter, replayValue] of [
        ['readyState', nativeReadyState, () => replayReady ? 4 : 1],
        ['status', nativeStatus, () => replayReady ? 200 : 0],
        ['statusText', nativeStatusText, () => replayReady ? 'OK' : ''],
        ['responseURL', nativeResponseURL, () => replayReady ? url : '']
    ]) {
        Object.defineProperty(xhr, property, {
            configurable: true,
            get() { return replaying ? replayValue() : nativeGetter.call(xhr) }
        })
    }
    xhr.getAllResponseHeaders = function () {
        return replaying ? (replayReady ? cachedHeaders : '') : originalGetAllResponseHeaders.call(this)
    }
    xhr.getResponseHeader = function (name) {
        return replaying ? (replayReady ? responseHeader(cachedHeaders, name) : null) : originalGetResponseHeader.call(this, name)
    }
    xhr.setRequestHeader = function (name, value) {
        // Auth-related headers are fingerprinted in memory by the cache. No
        // secrets are logged or included in console diagnostics.
        const key = String(name).toLowerCase()
        requestHeaders[key] = requestHeaders[key] ? requestHeaders[key] + ', ' + String(value) : String(value)
        return originalSetRequestHeader.apply(this, arguments)
    }
    xhr.abort = function () {
        if (!replaying) return originalAbort.apply(this, arguments)
        if (replayTimer !== null) clearTimeout(replayTimer)
        replayTimer = null
        replaying = false
        replayReady = false
        cachedRawText = null
        try { originalAbort.call(xhr) } catch {}
        modifiedText = null
        modification = null
        request++
        try { xhr.dispatchEvent(new Event('abort')) } catch {}
        try { xhr.dispatchEvent(new Event('loadend')) } catch {}
    }

    xhr.open = function (requestMethod, requestUrl) {
        if (replayTimer !== null) { clearTimeout(replayTimer); replayTimer = null }
        replaying = false
        replayReady = false
        cachedRawText = null
        cachedHeaders = ''
        method = String(requestMethod).toUpperCase()
        requestHeaders = {}
        url = String(requestUrl)
        outgoingRequestBody = null;
        modification = null;
        modifiedText = null;
        request++;

        return originalOpen.apply(this, arguments);
    }

    function sendModified(body) {
        try { menuReplayCache?.noteRequest(method, url) } catch {}
        let hit = null
        try {
            hit = menuReplayCache?.get({ url, method, body, headers: requestHeaders,
                responseType: xhr.responseType }) || null
        } catch (err) { console.warn('[VT Instant Menus] Cache lookup bypassed', err) }
        if (hit) {
            replaying = true
            replayReady = false
            cachedRawText = hit.text
            cachedHeaders = hit.headers
            const current = request
            // At no point send a second network request on a cache hit.
            replayTimer = setTimeout(() => {
                replayTimer = null
                if (current !== request || !replaying) return
                replayReady = true
                for (const type of ['loadstart', 'readystatechange', 'load', 'loadend']) {
                    if (current !== request || !replaying) break
                    try { xhr.dispatchEvent(new Event(type)) }
                    catch (err) { console.error('[VT Instant Menus] Cached XHR event', err) }
                }
            }, 0)
            return
        }
        return originalSend.call(xhr, body)
    }

    xhr.send = function (body) {
        for (let modifier of requestModifiers) {
            try {
                body = modifier(url, body)
            } catch (err) {
                console.error('an xhr request modifier failed', err)
            }
        }

        outgoingRequestBody = body; //final payload, after request modifiers (e.g. startup routing)
        if (!blocked) return sendModified(body); //sync native send on cache miss

        functions.waitForCondition(() => !blocked).then(() => sendModified(body)).catch((err) => {
            console.error('failed to send xhr request', err)
        })
    }

    return xhr;
}

XMLHttpRequest.prototype = OriginalXMLHttpRequest.prototype;
for (let key of [ 'UNSENT', 'OPENED', 'HEADERS_RECEIVED', 'LOADING', 'DONE' ]) {
    XMLHttpRequest[key] = OriginalXMLHttpRequest[key]
}

window.XMLHttpRequest = XMLHttpRequest;

function addResponseModifier(func) {
    responseModifiers.push(func)
}

//request modifiers are synchronous, so send() stays synchronous
function addRequestModifier(func) {
    requestModifiers.push(func)
}

function block() {
    blocked = true;
}

function unblock() {
    blocked = false;
}

module.exports = {
    addResponseModifier,
    addRequestModifier,
    setMenuReplayCache,
    block,
    unblock
}