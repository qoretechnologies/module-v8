// Copyright (C) 2026 Qore Technologies, s.r.o.
// SPDX-License-Identifier: MIT
// an action whose option has a dynamic type; each field of the type has a function of its own: allowed values, the
// allowed values of the elements of a list, and a default value; each value names the runtime that the function ran
// in: "restricted" in a tenant's program, which refuses child_process, otherwise "full-" and the ID of the process;
// any require('child_process') that fails gives "restricted", so only a runtime that loads it gives "full-"
const text = (n, more) => ({'display_name': n, 'short_desc': n, 'desc': n, ...more});
const where = () => {
    try {
        require('child_process');
        return 'full-' + process.pid;
    } catch (e) {
        return 'restricted';
    }
};
const value = (v) => text(v, {'value': v});
exports.actionsCatalogue = {
    registerAppActions: function(api) {
        api.registerApp(text('dyn-helper', {'name': 'dyn-helper', 'groups': ['Other'], 'logo': 'PHN2Zy8+',
            'logo_file_name': 'test.svg', 'logo_mime_type': 'image/svg+xml',
            'rest': {'data': 'json', 'url': 'tsrest-dyn-helper://conn.example.com'}}));
        api.registerAction(text('choose', {'app': 'dyn-helper', 'action': 'choose', 'action_code': 2,
            'api_function': async () => ({}),
            'options': {'nested': text('nested', {'type': 'hash', 'get_dynamic_type': async () => ({
                'type': 'hash', 'fields': {
                    'allowed': text('allowed', {'type': 'string',
                        'get_allowed_values': async () => [value('allowed-' + where())]}),
                    'list': text('list', {'type': 'list', 'element_type': 'string',
                        'get_element_allowed_values': async () => [value('element-' + where())]}),
                    'default': text('default', {'type': 'string',
                        'get_default_value': async () => 'default-' + where()}),
                }})})}}));
    },
};
