# Built-in custom apps

Each folder here with an `index.js` whose default export is an app created with `QoreAppCreator.createApp()` is
copied to `dist/customApps` by the build and registered in every catalogue, so every installation lists it.

None ship today. An example of the format is in `ts/examples/customApps/example` in the source repository; it is not
built or shipped, so it never appears in a customer's app catalogue. To load apps of your own without changing the
module, put them in a folder of the same layout and set `CUSTOM_APPS_DIR` to it.
A relative path starts in the directory containing the catalogue entry point.
Each app is loaded with `require()`
from that folder, so the folder must be able to resolve what the app imports, such as `@qoretechnologies/ts-toolkit`
from its own `node_modules`. A folder that does not exist means no custom apps; one that cannot be read is an error.

An app that cannot be loaded or registered, such as one with a broken file, an invalid name, the name of another custom
app, or the name of an app that another module provides (`BusinessCentral`), is skipped with an error in the log that
has the app's folder and the reason. All other apps are registered. Correct the app and restart the server to load it;
the module does not try a skipped app again.

If the app of the other module cannot be registered itself, as its module is missing, only this app is left out, with an
error in the log. Its name is free then, and a custom app with the name is registered.

Names are compared without regard to case. A custom app with the name of any other app of the catalogue takes its place:
the catalogue's app is then not available, and nothing is logged.
