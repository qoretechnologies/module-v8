# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT

%requires reflection

#! Reads everything that the process-wide registries hold for an app, without knowing what they are
/** All static members of the classes are read by reflection, so a registration that is added later is compared, too.
    The entries of two apps of the same definition are equal after the name of the app is taken out, except for values
    that are different for each app, as numbers that count registrations: see getVarying()
*/
class AppRegistryEntries {
    public {
        #! the classes with the state of the module, the action catalogue and the connection types
        const Registries = (
            "TypeScriptActionInterface::TypeScriptActionInterface",
            "TypeScriptActionInterface::TenantActionRunner",
            "DataProvider::DataProviderActionCatalog",
            "ConnectionProvider::ConnectionSchemeCache",
        );

        #! the depth to which values are read: a definition of an app has less
        const MaxDepth = 24;
    }

    private {
        string app;
        string lower;
        #! path -> value
        hash<string, string> entries;
        #! unique hash of an object -> its number: two places with the same object have the same number
        hash<string, int> objects;
    }

    private constructor(string app) {
        self.app = app;
        lower = app.lwr();
    }

    #! Returns the entries of an app: path -> value
    static hash<string, string> get(string app) {
        AppRegistryEntries e(app);
        foreach string name in (Registries) {
            Class cls = Class::forName(name);
            foreach string member in (sort(map $1.getName(), cls.getMembers(), $1 instanceof StaticMember)) {
                StaticMember m = cls.getStaticMember(member);
                e.find(cls.getName() + "::" + m.getName(), m.getValue(), 0);
            }
        }
        # the module's own class with the calls of an app is not visible here: these are its entries for an app
        foreach string name in (("getAppLoadPath", "getPostAuthCall", "getPostAuthCodeCall",
            "getConnectionUpdateOptions")) {
            e.add(name, call_static_method("TypeScriptActionInterface::TypeScriptActionInterface", name, app), 0);
        }
        return e.entries;
    }

    #! Returns the paths whose values are different for two undisturbed apps of the same definition
    static hash<string, bool> getVarying(hash<string, string> first, hash<string, string> second) {
        return map {$1: True}, keys (first + second), first{$1} != second{$1};
    }

    #! Returns the differences to undisturbed apps
    /** @param good the entries of undisturbed apps whose first uses were different: a value is good if one of them
        has it
        @param now the entries of the app
        @param varying see getVarying()
    */
    static list<string> compare(list<hash<string, string>> good, hash<string, string> now,
            hash<string, bool> varying) {
        hash<string, string> all = now;
        map all += $1, good;
        list<string> rv = ();
        foreach string path in (sort(keys all)) {
            if (!(map True, good, exists $1{path} == exists now{path} && ($1{path} == now{path} || varying{path}))) {
                rv += sprintf("%s: %s instead of %s", path, now{path} ?? "nothing", good[0]{path} ?? "nothing");
            }
        }
        return rv;
    }

    #! Returns True if a key or a text names the app
    private bool names(string text) {
        return text == app || text == lower || text.equalPartial(app + "/") || text == "tsrest-" + lower;
    }

    #! Returns True if a key names another app of the test, whose entries are not searched
    private bool isOther(string key) {
        return regex(key, "^(tsrest-)?(plain|tables)[0-9]+(/|$)", RE_Caseless);
    }

    private string neutral(string text) {
        return replace(replace(text, app, "APP"), lower, "app");
    }

    #! Looks for the app in a value that is not the app's
    private find(string path, auto value, int depth) {
        if (depth > 4) {
            return;
        }
        switch (value.typeCode()) {
            case NT_HASH:
                foreach hash<auto> i in (value.pairIterator()) {
                    if (names(i.key)) {
                        add(path + "." + neutral(i.key), i.value, 0);
                    } else if (!isOther(i.key)) {
                        find(path + "." + i.key, i.value, depth + 1);
                    }
                }
                break;
            case NT_LIST:
                foreach auto v in (value) {
                    find(path + "[]", v, depth + 1);
                }
                break;
            case NT_STRING:
                if (names(value)) {
                    entries{path} = neutral(value);
                }
                break;
        }
    }

    #! Adds a value of the app
    private add(string path, auto value, int depth) {
        if (depth > MaxDepth) {
            throw "TEST-ERROR", sprintf("%s: too deep", path);
        }
        switch (value.typeCode()) {
            case NT_HASH:
                entries{path} = "hash";
                foreach string key in (sort(keys value)) {
                    add(path + "." + neutral(key), value{key}, depth + 1);
                }
                break;
            case NT_LIST:
                entries{path} = "list of " + value.size();
                # the catalogue lists the action first that was used first
                if (value
                    && !(map True, value, !($1.typeCode() == NT_HASH && $1.hasKey("action") && $1.hasKey("app")))) {
                    value = sort(value, int sub (hash<auto> l, hash<auto> r) { return l.action <=> r.action; });
                }
                foreach auto v in (value) {
                    add(sprintf("%s[%d]", path, $#), v, depth + 1);
                }
                break;
            case NT_OBJECT: {
                string id = value.uniqueHash();
                objects{id} = objects{id} ?? (objects.size() + 1);
                entries{path} = sprintf("%s object %d", value.className(), objects{id});
                break;
            }
            case NT_CLOSURE:
            case NT_CALLREF:
                entries{path} = "code";
                break;
            default:
                entries{path} = neutral(sprintf("%y", value));
                break;
        }
    }
}
