// Copyright 2026 Qore Technologies, s.r.o.
// Loaded by ts-post-auth-options.qtest with the catalogue's ts/ directory as its base.
const { QorusRequest } = load('@qoretechnologies/ts-toolkit');
const { actionsCatalogue } = load('./dist/index.js');

// No provider traffic. Supply the discovery answers used by the real callbacks.
QorusRequest.get = async ({ path }) => {
    switch (path) {
        case '/oauth/userinfo':
            return { data: { accounts: [
                { is_default: true, base_uri: 'https://example.test', account_id: '42' },
            ] } };
        case '/oauth/token/accessible-resources':
            return { data: [{ id: 'cloud' }] };
        case '/oauth2/metadata':
            return { data: { dc: 'us1' } };
        case '/rest/v1/':
            return { data: { paths: { '/items': {} } } };
        default:
            throw new Error('Unexpected discovery request');
    }
};

async function runWithTimeout(p) {
    return await (typeof p === 'function' ? p() : p);
}

function registerConnections(api) {
    actionsCatalogue.initializeCatalogue();
    actionsCatalogue.loadAllNewApps();
    const names = [];
    for (const app of [...Object.values(actionsCatalogue.apps), ...Object.values(actionsCatalogue.existingApps)]) {
        const { name, rest, rest_modifiers } = app;
        if (!rest_modifiers?.set_options_post_auth && !rest_modifiers?.set_options_post_auth_code
                && name !== 'Mautic' && name !== 'ActiveCampaign') {
            continue;
        }
        // Register only the connection, without loading actions, schemas or triggers.
        const { display_name, short_desc, desc, groups, logo, logo_file_name, logo_mime_type } = app;
        api.registerDiscoveryInventory([{ app: name }]);
        api.registerApp({ name, display_name, short_desc, desc, groups, logo, logo_file_name, logo_mime_type,
            rest, rest_modifiers });
        names.push(name);
    }
    return names;
}
