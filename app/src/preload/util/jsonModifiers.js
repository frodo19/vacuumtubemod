//overriding json.parse so that when it parses innertube responses, we can manipulate it to remove ads and similar purposes

const modifiers = []
const jsonParse = JSON.parse;

JSON.parse = function (...args) {
    let json = jsonParse(...args)

    if (typeof json !== 'object' || json === null) return json;

    try {
        for (let modifier of modifiers) {
            json = modifier(json)
        }
    } catch (err) {
        console.error('a json modifier failed', err)
    }

    return json; //just to be safe, return what we have
}

// Internal non-mutating parse for code that only validates/keys API data.
// This avoids accidentally running expensive thumbnail/TV JSON modifiers
// while the cache checks a request or stores an unmodified server response.
Object.defineProperty(JSON.parse, '__vtRawParse', { value: jsonParse });

function addModifier(func) {
    modifiers.push(func)
}

module.exports = {
    addModifier
}