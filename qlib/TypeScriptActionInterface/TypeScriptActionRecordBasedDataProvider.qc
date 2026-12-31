# -*- mode: qore; indent-tabs-mode: nil -*-

/*  TypeScriptActionRecordBasedDataProvider.qc Copyright (C) 2023 - 2026 Qore Technologies s.r.o.

    Permission is hereby granted, free of charge, to any person obtaining a
    copy of this software and associated documentation files (the "Software"),
    to deal in the Software without restriction, including without limitation
    the rights to use, copy, modify, merge, publish, distribute, sublicense,
    and/or sell copies of the Software, and to permit persons to whom the
    Software is furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in
    all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
    FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
    DEALINGS IN THE SOFTWARE.
*/

#! Main module namespace
public namespace TypeScriptActionInterface {
public class TypeScriptActionRecordBasedDataProvider inherits TypeScriptActionDataProviderBase {
    public {
        hash<DataProviderInfo> info;

        #! Requires expression keys
        const RequiredExpressionKeys = (
            "display_name",
            "short_desc",
            "desc",
            "symbol",
        );

        #! Option functions
        const OptionFunctions = (
            "get_allowed_values",
            "get_element_allowed_values",
            "get_default_value",
            "rest_get_allowed_values",
            "rest_get_element_allowed_values",
        );

        #! The most IDs of created records in the text of an error; its args have all of them
        const MaxErrorIds = 50;
    }

    # the calls of the app hold its functions and the pool of its catalogue, which are process-wide: they are not
    # readable by subclasses, which use getTableList() and searchRecordsCall() (qoretechnologies/qore#6749)
    private:internal {
        hash<AsyncCallInfo> get_table_list;
        hash<AsyncCallInfo> get_record_type;

        *hash<AsyncCallInfo> begin_transaction;
        *hash<AsyncCallInfo> commit;
        *hash<AsyncCallInfo> rollback;
        *hash<AsyncCallInfo> search_records;
        *hash<AsyncCallInfo> create_records;
        *hash<AsyncCallInfo> update_records;
        *hash<AsyncCallInfo> upsert_records;
        *hash<AsyncCallInfo> delete_records;
    }

    private {
        hash<string, AbstractDataField> record_type;

        #! The values of the required record options that @ref record_type was retrieved with
        hash<auto> record_type_key = {};

        #! The names of the options that the app requires for its records
        list<string> required_options = ();

        *hash<string, *hash<string, hash<DataProviderOptionInfo>>> option_map;

        #! Option function map; type -> function map
        *hash<string, hash<string, hash<auto>>> ofmap;

        const DataProviderArgInfoTypedHash = TypedHash::forName("DataProviderArgInfo");
        const ArgInfoMembers = map $1.getName(), DataProviderArgInfoTypedHash.getMembers();
    }

    #! Returns the table list of the app, through the module's call path
    private auto getTableList(hash<DataContextInfo> cctx) {
        return getAsyncValue(get_table_list, cctx);
    }

    #! Returns True if the app can search records
    private bool supportsSearchRecords() {
        return exists search_records;
    }

    #! Returns the time limit of the app's search function, which also applies to each block of its records
    /** @return the app's own limit, or @ref nothing if it has none, in which case the module's call time limit applies
        when the call is made
    */
    private *date getSearchLimit() {
        return search_records.to;
    }

    #! Calls the app's search function through the module's call path and returns its result
    private auto searchRecordsCall(hash<DataContextInfo> cctx, auto arg0, auto arg1) {
        return getAsyncValue(search_records, cctx, arg0, arg1);
    }

    #! Creates the object from the arguments
    constructor(string name, hash<DataProviderInfo> info, *hash<string, hash<string, hash<auto>>> ofmap,
            ActionFunctionContext fctx, *RestConnection conn) : TypeScriptActionDataProviderBase(name, fctx) {
        info.name = name;
        info.desc = sprintf("Record-based data provider for app `%s` table `%s`", app, name);
        self.info = info;
        hash<AppInfo> appinfo = TsaiProcessState::Internal.getInitializedRecordBasedAppInfo(fctx.app);
        get_table_list = appinfo.get_table_list;
        get_record_type = appinfo.get_record_type;
        begin_transaction = appinfo.begin_transaction;
        omap.tables = appinfo.get_table_list;
        commit = appinfo.commit;
        rollback = appinfo.rollback;
        search_records = appinfo.search_records;

        create_records = appinfo.create_records;
        update_records = appinfo.update_records;
        upsert_records = appinfo.upsert_records;
        delete_records = appinfo.delete_records;
        required_options = map $1.key, ((appinfo.search_options ?? {}) + appinfo.create_options).pairIterator(),
            $1.value.required;

        self.ofmap = ofmap;

        if (conn) {
            # the new object gets its connection's logger from the module's code: the public setLogger() refuses code
            # that acts for sandboxed code an object that its sandbox did not create, such as one that the module
            # creates while it serves that code (qoretechnologies/qore#6842)
            setNewConnection(conn);
        }
    }

    #! Removes what was retrieved with another connection
    private resetConnectionData() {
        TypeScriptActionDataProviderBase::resetConnectionData();
        remove record_type;
        record_type_key = {};
    }

    #! Evaluates the option functions with the connection that has been set
    private connectionSet() {
        if (!ofmap) {
            return;
        }
        hash<auto> action_ctx += {
            "app": app,
            "action": action,
        };
        # evaluate / resolve options using option functions
        foreach hash<auto> i in ((remove ofmap).pairIterator()) {
            foreach hash<auto> j in (i.value.pairIterator()) {
                if (!j.value) {
                    continue;
                }
                try {
                    updateOptionIntern(i.key, j.key, j.value, \action_ctx);
                } catch (hash<ExceptionInfo> ex) {
                    TSAI::error("Error evaluating option functions in @%s/%s for %s option %y in table %y: %s", app,
                        action, i.key, j.key, name, TSAI::getExceptionText(ex));
                }
            }
        }
    }

    #! Update option from functions
    private updateOptionIntern(string type, string option, hash<auto> fmap, reference<hash<auto>> action) {
        type += "_options";
        string key = type + "_" + option;
        if (TsaiProcessState::Internal.getOptionFunctions(\action, self, key, \fmap)) {
            if (omap{key} || romap{key}) {
                info{type}{option}.ref_data = key;
            }
            if (eomap{key} || reomap{key}) {
                info{type}{option}.element_ref_data = key;
            }
            if (dvmap{key}) {
                info{type}{option}.default_ref_data = key;
            }
        }
    }

    #! Begins a transaction with a data provider
    /** Has no effect if the data provider does not require transaction management

        @see:
        - commit()
        - rollback()
    */
    beginTransaction() {
        if (!begin_transaction) {
            return;
        }
        getAsyncValue(begin_transaction, getCallContextInfo());
    }

    #! Commits data written to the data provider
    /** Has no effect if the data provider does not support transaction management

        @see:
        - beginTransaction()
        - rollback()
    */
    commit() {
        if (!commit) {
            return;
        }
        getAsyncValue(commit, getCallContextInfo());
    }

    #! Rolls back data written to the data provider
    /** Has no effect if the data provider does not support transaction management

        @see:
        - beginTransaction()
        - commit()
    */
    rollback() {
        if (!rollback) {
            return;
        }
        getAsyncValue(rollback, getCallContextInfo());
    }

    #! Returns the description of the record type, if any
    /** @param search_options to be included and processed by validateSearchOptions() if
        \a recordRequiresSearchOptions() is @ref True for this provider, otherwise any value provided in this argument
        is ignored
    */
    private *hash<string, AbstractDataField> getRecordTypeImpl(*hash<auto> search_options) {
        return getRecordTypeIntern(NOTHING, search_options);
    }

    #! Returns the description of the record type in the context of the given options
    private *hash<string, AbstractDataField> getRecordTypeWithOptionsImpl(*hash<auto> options,
            *hash<auto> search_options) {
        return getRecordTypeIntern(options, search_options);
    }

    #! Returns the description of the record type for creating records in the context of the given options
    private *hash<string, AbstractDataField> getCreateRecordTypeWithOptionsImpl(*hash<auto> options,
            *hash<auto> create_options) {
        return getRecordTypeIntern(options, create_options);
    }

    #! Returns the description of the record type for updating records in the context of the given options
    private *hash<string, AbstractDataField> getUpdateRecordTypeWithOptionsImpl(*hash<auto> options,
            *hash<auto> search_options) {
        return getRecordTypeIntern(options, search_options);
    }

    #! Returns an iterator for zero or more records matching the search options
    /** @param block_size the number of records in a read block; must be a positive number
        @param where_cond the search criteria; will be processed by processSearchParameters()
        @param search_options the search options; will be processed by validateSearchOptions()

        @return a bulk record interface object that will return the records in bulk format

        @throw INVALID-BLOCK-SIZE the block size must be a positive number
        @throw INVALID-OPERATION the data provider does not support reading

        @since DataProvider 2.3
    */
    AbstractDataProviderBulkRecordInterface searchRecordsBulk(int block_size = 1000,
            *hash<auto> where_cond, *hash<auto> search_options) {
        search_options = getOptionsWithTable(search_options);
        hash<DataContextInfo> cctx = getCallContextInfo({
            "table": name,
        });
        where_cond = cast<*hash<DataProviderExpression>>(getSearchExpression(where_cond, search_options));
        # the main system's own code that a sandbox governs: the process server makes the search, if it is used
        if (*AbstractDataProviderBulkRecordInterface search = TsaiProcessState::Internal.runnerSearchHost(self, conn,
            block_size, where_cond, search_options, cctx, search_records.to)) {
            return search;
        }
        bool tenant = TenantActionRunner::isTenantCall(self);
        if (SandboxManager::isSandboxed() || tenant || TSAI::checkInProcessServer()) {
            # in-process pool uses the same path as direct execution; a sandboxed caller's calls and the calls for a
            # tenant's connection are dispatched to the tenant runner
            *code get_records = getAsyncValue(search_records, cctx,
                info.supports_native_search ? convertExpression(where_cond) : NOTHING,
                info.supports_native_search ? search_options : NOTHING);
            return new TypeScriptBulkRecordInterface(block_size, self, get_records, cctx,
                info.supports_native_search ? NOTHING : where_cond, search_options, getSearchLimit());
        } else if (TSAI::checkServer()) {
            return new TypeScriptBulkRecordProxyInterface(block_size, self, conn.name, conn.getRealOptions(),
                where_cond, search_options, cctx, getSearchLimit());
        } else {
            *code get_records = getAsyncValue(search_records, cctx,
                info.supports_native_search ? convertExpression(where_cond) : NOTHING,
                info.supports_native_search ? search_options : NOTHING);
            return new TypeScriptBulkRecordInterface(block_size, self, get_records, cctx,
                info.supports_native_search ? NOTHING : where_cond, search_options, getSearchLimit());
        }
    }

    #! Returns an iterator for zero or more records matching the search options
    /** @param block_size the number of records in a read block; must be a positive number
        @param where_cond the search criteria; will be processed by processSearchParameters()
        @param search_options the search options; will be processed by validateSearchOptions()

        @return a bulk record interface object that will return the records in bulk format

        @throw INVALID-BLOCK-SIZE the block size must be a positive number
        @throw INVALID-OPERATION the data provider does not support reading

        @since DataProvider 2.3
    */
    AbstractDataProviderBulkRecordInterface searchRecordsBulk(int block_size = 1000,
            *hash<DataProviderExpression> where_cond, *hash<auto> search_options) {
        search_options = getOptionsWithTable(search_options);
        hash<DataContextInfo> cctx = getCallContextInfo({
            "table": name,
        });
        where_cond = processSearchParameters(where_cond, search_options);
        # the main system's own code that a sandbox governs: the process server makes the search, if it is used
        if (*AbstractDataProviderBulkRecordInterface search = TsaiProcessState::Internal.runnerSearchHost(self, conn,
            block_size, where_cond, search_options, cctx, search_records.to)) {
            return search;
        }
        bool tenant = TenantActionRunner::isTenantCall(self);
        if (SandboxManager::isSandboxed() || tenant || TSAI::checkInProcessServer()) {
            # in-process pool uses the same path as direct execution; a sandboxed caller's calls and the calls for a
            # tenant's connection are dispatched to the tenant runner
            *code get_records = getAsyncValue(search_records, cctx,
                info.supports_native_search ? convertExpression(where_cond) : NOTHING,
                info.supports_native_search ? search_options : NOTHING);
            return new TypeScriptBulkRecordInterface(block_size, self, get_records, cctx,
                info.supports_native_search ? NOTHING : where_cond, search_options, getSearchLimit());
        } else if (TSAI::checkServer()) {
            return new TypeScriptBulkRecordProxyInterface(block_size, self, conn.name, conn.getRealOptions(),
                where_cond, search_options, cctx, getSearchLimit());
        } else {
            *code get_records = getAsyncValue(search_records, cctx,
                info.supports_native_search ? convertExpression(where_cond) : NOTHING,
                info.supports_native_search ? search_options : NOTHING);
            return new TypeScriptBulkRecordInterface(block_size, self, get_records, cctx,
                info.supports_native_search ? NOTHING : where_cond, search_options, getSearchLimit());
        }
    }

    #! Returns the search options with the name of the table
    /** The caller's options can have a type for all their values, such as \c hash<string, int>, which does not accept
        the name; they are copied to a hash without such a type
    */
    private:internal hash<auto> getOptionsWithTable(*hash<auto> search_options) {
        hash<auto!> rv = search_options ?? {};
        rv.table = name;
        return rv;
    }

    static hash<DataProviderInfo> getDataProviderInfo(hash<AppInfo> appinfo,
            reference<hash<string, hash<string, hash<auto>>>> ofmap) {
        hash<DataProviderInfo> rv = <DataProviderInfo>{
            "type": "TypeScriptActionRecordBasedDataProvider",
        };
        if (appinfo.commit) {
            rv.transaction_management = True;
        }
        if (appinfo.search_records) {
            rv.supports_read = True,
            rv.supports_bulk_read = True;
            rv.supports_search_expressions = True;
            rv.has_record = True;
        }
        if (appinfo.search_options) {
            rv.search_options = map {$1.key: getDataProviderOption(appinfo.app.name, "search", $1.key, $1.value,
                \ofmap.search{$1.key})}, appinfo.search_options.pairIterator();
        }
        if (appinfo.search_options || appinfo.search_records) {
            # add in search options that are always supported, also for an app without search options of its own,
            # such as each app without expressions of its own (qoretechnologies/qore#10000)
            map rv.search_options{$1.key} = $1.value,
                GenericRecordSearchOptions{"requires_result", "max_records", "limit"}.pairIterator(),
                    !rv.search_options{$1.key};
        }

        if (appinfo.expressions) {
            rv.expressions = map {$1.key: getExpression(appinfo.app.name, $1.key, $1.value)},
                appinfo.expressions.pairIterator();
            rv.supports_native_search = True;
        } else if (appinfo.search_records) {
            # the module applies a search's condition itself to the pages of an app without expressions of its own,
            # with the generic expressions of DataProvider, as a provider that filters its records locally does
            rv.expressions = AbstractDataProvider::GenericExpressions;
        }
        if (appinfo.create_records) {
            rv.supports_create = True;
            rv.supports_bulk_create = True;
            if (appinfo.create_options) {
                rv.create_options = map {$1.key: getDataProviderOption(appinfo.app.name, "create", $1.key, $1.value,
                    \ofmap.create{$1.key})}, appinfo.create_options.pairIterator();
            }
        }
        if (appinfo.update_records) {
            rv.supports_update = True;
        }
        if (appinfo.upsert_records) {
            rv.supports_upsert = True;
            rv.supports_bulk_upsert = True;
            if (appinfo.upsert_options) {
                rv.upsert_options = map {$1.key: getDataProviderOption(appinfo.app.name, "upsert", $1.key, $1.value,
                    \ofmap.upsert{$1.key})}, appinfo.upsert_options.pairIterator();
            }
        }
        if (appinfo.delete_records) {
            rv.supports_delete = True;
        }
        return rv;
    }

    #! Converts expressions to the format required by the JS / TS code
    private *hash<auto> convertExpression(auto exp) {
        return exists exp ? {
            "value": exp,
        } : NOTHING;
    }

    #! Converts expressions to the format required by the JS / TS code
    private *hash<auto> convertExpression(hash<auto> exp) {
        if (exp.hasKey("args")) {
            exp.args = map convertExpression($1), exp.args;
        }
        return exp;
    }

    #! Returns an iterator for zero or more records matching the search options
    /** @param where_cond the search criteria; after processing by processSearchParameters()
        @param search_options the search options after processing by validateSearchOptions()
    */
    private AbstractDataProviderRecordIterator searchRecordsImpl(*hash<auto> where_cond,
            *hash<auto> search_options) {
        return searchRecordsBulk(1000, where_cond, search_options).getRecordIterator();
    }

    #! Returns a single record matching the search options
    /** @param where_cond the search criteria
        @param search_options the search options after processing by validateSearchOptions()

        @throw MULTIPLE-RECORDS-ERROR multiple records found
    */
    private *hash<auto> searchSingleRecordImpl(*hash<auto> where_cond, *hash<auto> search_options) {
        AbstractDataProviderRecordIterator i = searchRecordsBulk(2, where_cond, search_options).getRecordIterator();
        if (!i.next()) {
            return;
        }
        hash<auto> rv = i.getValue();
        if (i.next()) {
            error("MULTIPLE-RECORDS-ERROR", "More than one record found for single-record search: %y",
                TypeScriptProxy::valueNames(where_cond));
        }
        return rv;
    }

    private *hash<auto> createRecordImpl(hash<auto> rec, *hash<auto> create_options) {
        if (!create_records) {
            throw "INVALID-OPERATION", sprintf("Data provider %y does not support record creation", getName());
        }
        create_options.table = name;
        rec = getColumns(rec);
        *hash<auto> rv = getAsyncValue(create_records, getCallContextInfo(), rec, create_options);
        checkCreateResult(1, rv);
        foreach hash<auto> h in ((rec + rv).contextIterator()) {
            # return the first record + any output data
            return h;
        }
    }

    #! Creates the given records in the data provider
    /** @param recs a hash representing multiple input records, where the keys are record names and values are either
        lists of record values or a single value that applies to all records
        @param create_options the create options after processing by validateCreateOptions()

        @return the data written to the data provider for each record
    */
    private *hash<auto> createRecordsBulkImpl(hash<auto> recs, *hash<auto> create_options) {
        if (!create_records) {
            throw "INVALID-OPERATION", sprintf("Data provider %y does not support record creation", getName());
        }
        create_options.table = name;
        recs = makeBulk(recs);
        *hash<auto> rv = getAsyncValue(create_records, getCallContextInfo(), recs, create_options);
        # a hash without any column is one record without values, as the base class counts it
        checkCreateResult(recs ? recs.firstValue().size() : 1, rv);
        return recs + rv;
    }

    #! Refuses a result of a record creation that cannot be joined to the given records
    /** The result is joined to the given records by position: with a column of another length, a record would get the
        ID of another one.  A function that gives no columns gives nothing to join, and is accepted.

        @param size the number of the given records
        @param rv the result of the function

        @throw CREATE-RECORD-ERROR a column of the result does not have one value for each given record; the error
        gives the first IDs that came back, as the records that they belong to exist, and its args have the whole
        result as \c result
    */
    private:internal checkCreateResult(int size, *hash<auto> rv) {
        *hash<auto> columns = map {$1.key: $1.value}, rv.pairIterator(), $1.value.typeCode() == NT_LIST;
        *string wrong = (map $1.key, columns.pairIterator(), $1.value.size() != size)[0];
        if (!exists wrong) {
            return;
        }
        # the names that the services use for an ID
        *string id = (map $1, keys columns, $1 =~ /^(_?id|gid|key)$/i)[0];
        string created = "no ID came back";
        if (exists id && columns{id}) {
            list<auto> ids = columns{id};
            created = "the IDs that came back: " + (map $1.toString(), ids[0..MaxErrorIds - 1]).join(", ");
            if (ids.size() > MaxErrorIds) {
                created += sprintf(", and %d more", ids.size() - MaxErrorIds);
            }
        }
        throw "CREATE-RECORD-ERROR", sprintf("the function for creating records in table %y returned %d value%s in "
            "column %y for %d given record%s: the result cannot be assigned to the records; some of them may exist, "
            "so check that before you create any of them again; %s", name, columns{wrong}.size(),
            columns{wrong}.size() == 1 ? "" : "s", wrong, size, size == 1 ? "" : "s", created), {"result": rv};
    }

    private int updateRecordsImpl(hash<auto> set, *hash<auto> where_cond, *hash<auto> search_options) {
        if (!update_records) {
            throw "INVALID-OPERATION", sprintf("Data provider %y does not support record updating", getName());
        }
        where_cond = TsaiProcessState::checkTableChange(app, name, where_cond);
        search_options.table = name;
        return getAsyncValue(update_records, getCallContextInfo(), set, getSearchExpression(where_cond),
            search_options);
    }

    private string upsertRecordImpl(hash<auto> rec, *hash<auto> upsert_options) {
        if (!upsert_records) {
            throw "INVALID-OPERATION", sprintf("Data provider %y does not support record upserting", getName());
        }
        upsert_options.table = name;
        rec = getColumns(rec);
        *list<auto> rv = getAsyncValue(upsert_records, getCallContextInfo(), rec, upsert_options);
        return rv[0] ?? UpsertResultVerified;
    }

    private *list<string> upsertRecordsBulkImpl(hash<auto> recs, *hash<auto> upsert_options) {
        if (!upsert_records) {
            throw "INVALID-OPERATION", sprintf("Data provider %y does not support record upserting", getName());
        }
        upsert_options.table = name;
        recs = makeBulk(recs);
        *list<auto> rv = getAsyncValue(upsert_records, getCallContextInfo(), recs, upsert_options);
        return rv ?? map UpsertResultVerified, xrange(recs.firstValue().size());
    }

    private int deleteRecordsImpl(*hash<auto> where_cond, *hash<auto> search_options) {
        if (!delete_records) {
            throw "INVALID-OPERATION", sprintf("Data provider %y does not support record deletion", getName());
        }
        where_cond = TsaiProcessState::checkTableChange(app, name, where_cond);
        search_options.table = name;
        return getAsyncValue(delete_records, getCallContextInfo(), getSearchExpression(where_cond), search_options);
    }


    #! Returns one record as columns with one value each; a list is the value of its field like any other
    private static hash<auto> getColumns(hash<auto> rec) {
        return map {$1.key: ($1.value,)}, rec.pairIterator();
    }

    #! Returns several records as columns; a value that is no list is the value of each record
    private static hash<auto> makeBulk(hash<auto> rec) {
        hash<auto> rv;
        # get list size
        int lsize;
        foreach auto v in (rec.iterator()) {
            if (v.typeCode() == NT_LIST) {
                lsize = v.size();
                break;
            }
        }
        if (!exists lsize) {
            return map {$1.key: ($1.value,)}, rec.pairIterator();
        }
        if (!lsize) {
            return map {$1: ()}, keys rec;
        }
        foreach hash<auto> i in (rec.pairIterator()) {
            if (i.value.typeCode() == NT_LIST) {
                rv{i.key} = i.value;
            } else {
                rv{i.key} = map i.value, xrange(lsize);
            }
        }
        return rv;
    }

    #! Returns static info about the data provider
    private hash<DataProviderInfo> getStaticInfoImpl() {
        return info;
    }

    #! Returns the record type for the given options
    /** The app's function gets the options of the data context if no options are given, and the options of the record
        operation in any case.  The type is kept until a call has another value for an option that the app requires for
        its records, such as the sheet of a spreadsheet.  A call without a value for any of these options gets the
        type that was retrieved last.
    */
    private synchronized *hash<string, AbstractDataField> getRecordTypeIntern(*hash<auto> options,
            *hash<auto> record_options) {
        options = (options ?? TSAI::getDataContextHash()) + record_options;
        hash<auto> key = map {$1: options{$1}}, required_options, exists options{$1};
        if (!record_type || (key && key != record_type_key)) {
            auto v = getAsyncValue(get_record_type, getCallContextInfo(options), name);
            AnswerFunctionsHelper afh();
            record_type = TypeScriptActionInterface::getType("record_type", v, NOTHING, NOTHING, self).getFields();
            record_type_key = key;
        }
        return TsaiProcessState::fieldsForCaller(record_type);
    }

    private static hash<DataProviderOptionInfo> getDataProviderOption(string app, string type, string name, auto v,
            reference<hash<auto>> option_functions) {
        if (v.typeCode() != NT_HASH) {
            throw "SEARCH-OPTION-TYPE-ERROR", sprintf("The '%s_options' function for app %y search option %y "
                "returned type %y; expecting \"hash\"", type, app, name, v.fullType());
        }
        hash<auto> opt = v;
        option_functions = remove opt{OptionFunctions};
        opt.type = TypeScriptActionInterface::getType(type + " option " + name + " type", opt.type, opt.required,
            remove opt.element_type);
        return cast<hash<DataProviderOptionInfo>>(opt);
    }

    private static hash<DataProviderExpressionInfo> getExpression(string app, string name, auto v) {
        if (v.typeCode() != NT_HASH) {
            throw "EXPRESSION-TYPE-ERROR", sprintf("The 'expressions' object for app %y expression %y is of invalid "
                "type %y; expecting \"hash\"", app, name, v.fullType());
        }
        *int type = ExpressionTypeDescMap{v.type};
        if (!type) {
            throw "EXPRESSION-TYPE-ERROR", sprintf("The 'expressions' object for app %y expression %y defines "
                "invalid type %y; known types: %y", app, name, v.type, keys ExpressionTypeDescMap);
        }
        remove v.type;
        *int subtype;
        if (v.hasKey("subtype")) {
            subtype = ExpressionSubtypeDescMap{remove v.subtype};
            if (!subtype) {
                throw "EXPRESSION-SUBTYPE-ERROR", sprintf("The 'expressions' object for app %y expression %y "
                    "defines invalid subtype %y; known subtypes: %y", app, name, v.subtype,
                    keys ExpressionSubtypeDescMap);
            }
        } else {
            subtype = DES_Generic;
        }
        if (v.roles.typeCode() != NT_LIST) {
            throw "EXPRESSION-ROLES-ERROR", sprintf("The 'expressions' object for app %y expression %y defines "
                "invalid roles value of type %y; expecting \"list\"", app, name, v.roles.fullType());
        }
        int role = foldl $1 | $2, (map getRole(name, name, $1), remove v.roles);
        softlist<hash<DataProviderSignatureTypeInfo>> args;
        *softlist<hash<DataProviderArgInfo>> arg_info;
        if (v.hasKey("args")) {
            if (v.args.typeCode() != NT_LIST) {
                throw "EXPRESSION-ARGS-ERROR", sprintf("The 'expressions' object for app %y expression %y "
                    "defines invalid args value of type %y; expecting \"list\"", app, name, v.args.fullType());
            }
            list<auto> arg_list = remove v.args;
            foreach auto a in (arg_list) {
                if (a.typeCode() != NT_HASH) {
                    throw "EXPRESSION-ARG-TYPE-ERROR", sprintf("The 'expressions' object for app %y "
                        "expression %y defines an invalid arg value of type %y; expecting \"hash\"", app, name,
                        a.fullType());
                }

                *hash<auto> this_arg_info = remove a{ArgInfoMembers};
                if ($#) {
                    if (this_arg_info && !arg_info) {
                        throw "EXPRESSION-ARG-INFO-ERROR", sprintf("The 'expressions' object for app %y "
                            "expression %y defines arg info with argument %d / %d; arg info must be either included "
                            "with all arguments or with none", app, name, $# + 1, arg_list.size());
                    }
                    if (!this_arg_info && arg_info) {
                        throw "EXPRESSION-ARG-INFO-ERROR", sprintf("The 'expressions' object for app %y "
                            "expression %y did not define arg info with argument %d / %d; arg info must be either "
                            "included with all arguments or with none", app, name, $# + 1, arg_list.size());
                    }
                }
                *int type_code = SignatureTypeDescMap{a.type_code};
                if (!type_code) {
                    throw "EXPRESSION-TYPE-ERROR", sprintf("The 'expressions' object for app %y expression %y "
                        "defines invalid type_code %y for argument %d; known type-codes: %y", app, name,
                        a.type_code, $# + 1, keys SignatureTypeDescMap);
                }
                *AbstractDataProviderType arg_type = a.type.typeCode() == NT_STRING
                    ? AbstractDataProviderTypeMap{a.type}
                    : TypeScriptActionInterface::getType("arg-" + ($# + 1), a.type);
                if (!arg_type) {
                    throw "EXPRESSION-ARG-TYPE-ERROR", sprintf("The 'expressions' object for app %y expression %y "
                        "defines unknown type %y for argument %d", app, name, a.type, $# + 1);
                }
                args += <DataProviderSignatureTypeInfo>{
                    "type_code": type_code,
                    "type": arg_type,
                };
                if (this_arg_info) {
                    arg_info += cast<hash<DataProviderArgInfo>>(this_arg_info + {
                        "allowed_values": (map cast<hash<AllowedValueInfo>>($1), this_arg_info.allowed_values),
                        "element_allowed_values": (map cast<hash<AllowedValueInfo>>($1),
                            this_arg_info.element_allowed_values),
                    });
                }
            }
        }

        auto rt = remove v.return_type;
        *AbstractDataProviderType return_type = rt.typeCode() == NT_STRING
            ? AbstractDataProviderTypeMap{rt}
            : TypeScriptActionInterface::getType("expression " + name + " return type", rt);
        if (!return_type) {
            throw "EXPRESSION-RETURN-TYPE-ERROR", sprintf("The 'expressions' object for app %y expression %y "
                "defines unknown return type %y", app, name, rt);
        }
        if (v.hasKey("group")) {
            v.groups = remove v.group;
        }
        return <DataProviderExpressionInfo>{
            "name": name,
            "type": type,
            "subtype": subtype,
            "role": role,
            "args": args,
            "arg_info": arg_info,
            "return_type": return_type,
        } + cast<hash<DataProviderExpressionInfo>>(v);
    }

    private static int getRole(string app, string exp, auto v) {
        if (v.typeCode() != NT_STRING) {
            throw "EXPRESSION-ROLE-ERROR", sprintf("The 'expressions' object for app %y expression %y defines "
                "invalid role %y with type %y; expecting \"string\"", app, exp, v, v.fullType());
        }
        *int role = RoleDescMap{v};
        if (!role) {
            throw "EXPRESSION-ROLE-ERROR", sprintf("The 'expressions' object for app %y expression %y defines "
                "invalid role %y; known roles: %y", app, v, keys RoleDescMap);
        }
        return role;
    }
}
}
