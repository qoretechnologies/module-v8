// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
//
// How require() of a restricted JavaScript program finds a file (qoretechnologies/qore#6845)
//
// This is the only implementation, and it has two users that must agree:
// - the loader of a restricted program (src/restricted-bootstrap.js): the build puts the text of this file into it
//   (cmake/EmbedJavaScript.cmake), so a change here needs a new build of the module
// - the scan of TenantActionRunner::probeApps(), which reads this file: it follows the files that the program loads
//
// The rule of the loader applies here too: the functions are taken when the resolver is made, before any code of the
// program runs, and nothing else of the program's globals and prototypes is used.  So there are no methods of strings
// and arrays, no regular expressions, no "for ... of", no spread of an array, and what a package.json says is read
// from its own properties only.
"use strict";

// fs and path: the modules of Node.js; roots: the real paths of the directories whose files can be loaded; denied:
// returns the error of a refusal for a text that says what is refused.
// Returns {resolveFile, insideRoots, isNotFound}; resolveFile() raises an error of denied()
// for a file that the program refuses to load, and one for which isNotFound() is true if a name has no file
module.exports = (fs, path, roots, denied) => {
    const { apply, defineProperty, getOwnPropertyDescriptor, ownKeys } = Reflect;
    const { isArray } = Array;
    const { Error, decodeURIComponent } = globalThis;
    const { parse: parseJson, stringify } = JSON;
    // method(object, ...args) for a method of a prototype
    const uncurry = (f) => (self, ...args) => apply(f, self, args);
    const startsWith = uncurry(String.prototype.startsWith);
    const endsWith = uncurry(String.prototype.endsWith);
    const indexOf = uncurry(String.prototype.indexOf);
    const slice = uncurry(String.prototype.slice);
    const toLowerCase = uncurry(String.prototype.toLowerCase);
    const { readFileSync, realpathSync: { native: realpathSync }, statSync } = fs;
    const { basename, dirname, resolve, sep } = path;

    // as path.join() for an absolute directory; path.join() of Node.js calls a method of the program's Array.prototype
    const join = (dir, p) => resolve(dir + sep + p) + (endsWith(p, '/') ? sep : '');

    // the value of an own property of parsed JSON, or undefined
    const own = (o, p) => {
        const d = o !== null && typeof o === 'object' ? getOwnPropertyDescriptor(o, p) : undefined;
        return d && d.value;
    };

    const codedError = (code, msg) => {
        const err = new Error(msg);
        defineProperty(err, 'code',
            {__proto__: null, value: code, writable: true, enumerable: true, configurable: true});
        return err;
    };

    // the real path of a file inside the roots, or null
    const insideRoots = (file) => {
        let real;
        try {
            real = realpathSync(file);
        } catch (e) {
            return null;
        }
        for (let i = 0; i < roots.length; ++i) {
            if (real === roots[i] || startsWith(real, roots[i] + sep)) {
                return real;
            }
        }
        return null;
    };

    // S_IFMT, S_IFREG and S_IFDIR
    const hasType = (f, type) => { try { return (statSync(f).mode & 0o170000) === type; } catch (e) { return false; } };
    const isFile = (f) => hasType(f, 0o100000);
    const isDir = (f) => hasType(f, 0o040000);

    // the first of the files with the extensions, or null
    const withExtension = (f) => isFile(f + '.js') ? f + '.js'
        : isFile(f + '.cjs') ? f + '.cjs'
        : isFile(f + '.json') ? f + '.json'
        : null;

    // the value of a field of the package.json of a directory, or undefined.  The walk up from the requiring directory
    // and a path can lead to a directory outside of the roots.  A package.json there is not read: it cannot hide a
    // package of the program, and no error has a text of it.  The file is checked as well, as it can be a link
    const packageField = (dir, field) => {
        const file = join(dir, 'package.json');
        if (!isFile(file) || !insideRoots(dir) || !insideRoots(file)) {
            return undefined;
        }
        // a package.json that cannot be read or parsed has no fields
        try { return own(parseJson(readFileSync(file, 'utf8')), field); } catch (e) { return undefined; }
    };

    // a file, a file with an extension, or a directory: the file that "main" of its package.json names, else its index
    // file; as in Node.js, "exports" counts only for a package that is required by its name (findInModules())
    const tryFile = (f) => {
        const file = isFile(f) ? f : withExtension(f);
        if (file) {
            return file;
        }
        if (isDir(f)) {
            const entry = packageField(f, 'main');
            if (typeof entry === 'string' && entry) {
                // as in Node.js, a directory that "main" names has its index file, and its package.json is not read
                const main = resolve(f, entry);
                const r = isFile(main) ? main : withExtension(main) || withExtension(join(main, 'index'));
                if (r) return r;
            }
            return withExtension(join(f, 'index'));
        }
        return null;
    };

    // ---- the "exports" field of a package, as for require() in Node.js ----

    // a part of a path that would leave the package, or reach a package inside it, also if it is percent-encoded
    const hasInvalidSegment = (p) => {
        let decoded;
        try {
            decoded = decodeURIComponent(p);
        } catch (e) {
            return true;
        }
        let start = 0;
        for (let i = 0; i <= decoded.length; ++i) {
            if (i === decoded.length || decoded[i] === '/' || decoded[i] === '\\') {
                const s = slice(decoded, start, i);
                if (s === '' || s === '.' || s === '..' || toLowerCase(s) === 'node_modules') {
                    return true;
                }
                start = i + 1;
            }
        }
        return false;
    };

    // the text with each "*" replaced
    const replaceStars = (text, star) => {
        let rv = '';
        for (let i = 0; i < text.length; ++i) {
            rv += text[i] === '*' ? star : text[i];
        }
        return rv;
    };

    // returns the path in the package for a target, null for a target that hides the name, or undefined if no condition
    // of the target applies; star is the text that the "*" of a pattern stands for
    const exportsTarget = (target, star, name) => {
        if (typeof target === 'string') {
            if (!startsWith(target, './') || hasInvalidSegment(slice(target, 2))) {
                throw codedError('ERR_INVALID_PACKAGE_TARGET',
                    `Invalid "exports" target ${stringify(target)} in the package '${name}'`);
            }
            return star === undefined ? target : replaceStars(target, star);
        }
        if (target === null) {
            return null;
        }
        if (isArray(target)) {
            // the first target that can be used
            let last = target.length ? undefined : null;
            let error;
            for (let i = 0; i < target.length; ++i) {
                let r;
                try {
                    r = exportsTarget(target[i], star, name);
                } catch (e) {
                    if (own(e, 'code') !== 'ERR_INVALID_PACKAGE_TARGET') throw e;
                    error = e;
                    continue;
                }
                if (r === undefined) continue;
                if (r !== null) return r;
                last = null;
                error = undefined;
            }
            if (error) throw error;
            return last;
        }
        if (typeof target === 'object') {
            // the conditions of require(); the order in the package decides which one is used
            const conditions = ownKeys(target);
            for (let i = 0; i < conditions.length; ++i) {
                const c = conditions[i];
                if (c === 'node' || c === 'require' || c === 'default') {
                    const r = exportsTarget(own(target, c), star, name);
                    if (r !== undefined) return r;
                }
            }
            return undefined;
        }
        throw codedError('ERR_INVALID_PACKAGE_TARGET', `Invalid "exports" target in the package '${name}'`);
    };

    // the file of a package that "exports" gives for a subpath: '.' for the package itself, or './<path>'
    const resolveExports = (dir, name, exp, subpath) => {
        // "exports" has names, which start with ".", or it is the target of the package itself
        const keys = typeof exp === 'object' && !isArray(exp) ? ownKeys(exp) : [];
        let names = 0;
        for (let i = 0; i < keys.length; ++i) {
            if (startsWith(keys[i], '.')) {
                ++names;
            }
        }
        if (names && names !== keys.length) {
            throw codedError('ERR_INVALID_PACKAGE_CONFIG',
                `"exports" of the package '${name}' has both names that start with "." and names that do not`);
        }
        let target;
        if (!names) {
            if (subpath === '.') {
                target = exportsTarget(exp, undefined, name);
            }
        } else if (getOwnPropertyDescriptor(exp, subpath) && indexOf(subpath, '*') < 0 && !endsWith(subpath, '/')) {
            target = exportsTarget(own(exp, subpath), undefined, name);
        } else {
            // the pattern with the longest text before its "*", then the longest one
            let best, bestBase, star;
            for (let k = 0; k < keys.length; ++k) {
                const key = keys[k];
                const i = indexOf(key, '*');
                if (i < 0 || indexOf(key, '*', i + 1) >= 0) continue;
                const base = slice(key, 0, i), end = slice(key, i + 1);
                if (subpath !== base && startsWith(subpath, base) && subpath.length >= key.length
                    && endsWith(subpath, end) && (best === undefined || base.length > bestBase.length
                        || (base.length === bestBase.length && key.length > best.length))) {
                    best = key;
                    bestBase = base;
                    star = slice(subpath, i, subpath.length - end.length);
                }
            }
            if (best !== undefined) {
                if (hasInvalidSegment(star)) {
                    throw codedError('ERR_INVALID_MODULE_SPECIFIER',
                        `'${name}${slice(subpath, 1)}' is not a valid name of a file of the package '${name}'`);
                }
                target = exportsTarget(own(exp, best), star, name);
            }
        }
        if (target === undefined || target === null) {
            throw codedError('ERR_PACKAGE_PATH_NOT_EXPORTED', subpath === '.'
                ? `No "exports" main defined in the package '${name}'`
                : `Package subpath '${subpath}' is not defined by "exports" in the package '${name}'`);
        }
        const file = join(dir, target);
        if (!isFile(file)) {
            throw codedError('MODULE_NOT_FOUND', `Cannot find module '${name}${slice(subpath, 1)}'`);
        }
        // a link in the package cannot lead out of it
        if (!startsWith(realpathSync(file), realpathSync(dir) + sep)) {
            throw denied(`loading a file outside of its package (${name}${slice(subpath, 1)})`);
        }
        return file;
    };

    // the length of the name of the package in <package>, <package>/<path>, or the same with @<scope>/<package>
    const packageNameLength = (id) => {
        let i = indexOf(id, '/');
        if (i > 1 && id[0] === '@' && i + 1 < id.length && id[i + 1] !== '/') {
            i = indexOf(id, '/', i + 1);
        }
        return i < 0 ? id.length : i;
    };

    // finds a bare name (<package> or <package>/<path>) in a node_modules directory
    const findInModules = (modules, id) => {
        const length = packageNameLength(id);
        if (length) {
            const name = slice(id, 0, length);
            const dir = join(modules, name);
            const exp = packageField(dir, 'exports');
            if (exp !== undefined && exp !== null) {
                return resolveExports(dir, name, exp, '.' + slice(id, length));
            }
        }
        return tryFile(join(modules, id));
    };

    // the real path of the file that a file in dir gets with require(id)
    const resolveFile = (id, dir) => {
        let found = null;
        if (startsWith(id, './') || startsWith(id, '../') || startsWith(id, '/') || id === '.' || id === '..') {
            found = tryFile(resolve(dir, id));
        } else {
            // node_modules, walking up from the requiring directory to the root of the file system, as in Node.js; a
            // file that is found outside of the roots is refused below
            let d = dir;
            for (;;) {
                if (basename(d) !== 'node_modules') {
                    const c = findInModules(join(d, 'node_modules'), id);
                    if (c) { found = c; break; }
                }
                const up = dirname(d);
                if (up === d) break;
                d = up;
            }
            // a root that is a node_modules directory serves bare names, as NODE_PATH does
            if (!found) {
                for (let i = 0; i < roots.length; ++i) {
                    if (basename(roots[i]) === 'node_modules') {
                        const c = findInModules(roots[i], id);
                        if (c) { found = c; break; }
                    }
                }
            }
        }
        if (!found) {
            throw codedError('MODULE_NOT_FOUND', `Cannot find module '${id}'`);
        }
        const real = insideRoots(found);
        if (!real) {
            throw denied(`loading a file outside of the module's roots (${id})`);
        }
        return real;
    };

    // true if an error says that a name has no file; any other error, such as one of the file system, is passed on
    const isNotFound = (e) => {
        const code = own(e, 'code');
        return code === 'MODULE_NOT_FOUND' || code === 'ERR_PACKAGE_PATH_NOT_EXPORTED'
            || code === 'ERR_INVALID_PACKAGE_TARGET' || code === 'ERR_INVALID_PACKAGE_CONFIG'
            || code === 'ERR_INVALID_MODULE_SPECIFIER';
    };

    return {__proto__: null, resolveFile, insideRoots, isNotFound};
};
