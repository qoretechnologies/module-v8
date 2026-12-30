# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  TypeScriptBulkRecordInterface.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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

#! Main namespace for the TypeScriptActionInterface module
public namespace TypeScriptActionInterface {
#! Interface for bulk record operations for TypeScript app search actions
public class TypeScriptBulkRecordInterface inherits AbstractDataProviderBulkRecordInterface {
    public {
    }

    # the calls of the app are not readable by subclasses (qoretechnologies/qore#6749)
    private:internal {
        *code get_records_code;
        *hash<AsyncCallInfo> get_records;
    }

    private:internal {
        TypeScriptActionRecordBasedDataProvider prov;
        *hash<DataContextInfo> cctx;
        *hash<DataProviderExpression> where_exp;
        # the code and the text of the error that ended the search
        *hash<auto> failure;
    }

    #! Creates the object from the arguments
    /** @param block_size the number of records in a block
        @param prov the data provider of the table
        @param get_records the function of the app that returns the next block
        @param cctx the context of the search
        @param where_exp the search criteria, if the app does not apply them itself
        @param search_options the search options
        @param call_limit the time limit of the app's calls, which applies to each call for a block; if not given, the
        module's call time limit applies when a block is read; see
        @ref TypeScriptActionInterface::TypeScriptActionInterface::setCallTimeout()
        "TypeScriptActionInterface::setCallTimeout()"
    */
    constructor(int block_size, TypeScriptActionRecordBasedDataProvider prov, *code get_records,
            *hash<DataContextInfo> cctx, *hash<DataProviderExpression> where_exp, *hash<auto> search_options,
            *date call_limit)
            : AbstractDataProviderBulkRecordInterface(block_size, search_options.requires_result,
                search_options.max_records, search_options.limit) {
        self.prov = prov;
        if (get_records) {
            get_records_code = get_records;
            self.get_records = <AsyncCallInfo>{
                "key": UUID::get(),
                "app": prov.app,
                "action": prov.action,
                "type": "get_records",
                "label": sprintf("get_records() for @%s/%s", prov.app, prov.action),
                "async_call": get_records_code,
                "to": call_limit,
            };
        }
        self.cctx = cctx;
        # only provided when the provider does not support native search
        self.where_exp = where_exp;
    }

    #! Returns the record description, if available
    *hash<string, AbstractDataField> getRecordType() {
        return prov.getRecordType();
    }

    #! Returns a hash of lists (or constant values) according to the block size or @ref nothing if no more data is available
    /** @return a hash of lists (or constant values) according to the block size or @ref nothing if no more data is
        available

        @throw INVALID-ITERATOR the iterator is not pointing at a valid element

        @note
        - This call moves the internal record pointer forward, therefore multiple calls of this methods will
          return different results as long as data is available
        - The first hash key must be assigned to a list and cannot be assigned to a constant value
        - After an error in fetching or filtering a block, every further call raises an error with the same code
          without calling the app: the app can have moved on by a block that was not received, for example when its
          answer came after the time limit.  The text can differ from the first one, as the data of the error are left
          out of it.  After a call that was cancelled or stopped, the code is \c SEARCH-ERROR, unless the calling thread
          is cancelled
        - \c MAX-RECORDS-EXCEEDED and \c NO-DATA are raised after this call, by
          AbstractDataProviderBulkRecordInterface, and are not kept: a further call can ask the app for the next block
          and raises the error again.  When the app has no more records, a search that raised \c MAX-RECORDS-EXCEEDED
          ends as if it had given all of them.  A search that raised one of the two must not be continued
        - A search is for one caller at a time: there is no lock, and a call during another one normally raises
          \c SEARCH-ERROR, but this is not guaranteed
    */
    *hash<auto> getValueImpl() {
        if (failure) {
            TSAI::throwSearchFailure(failure);
        }
        # the search counts as failed until the block is there: a cancelled thread or a stopped program can also end the
        # catch block below
        failure = TSAI::SearchEndedError;
        try {
            *hash<auto> rv = readBlock();
            remove failure;
            return rv;
        } catch (hash<ExceptionInfo> ex) {
            defer_thread_cancel(sub () {
                failure = TSAI::getSearchFailure(ex);
            });
            rethrow;
        }
    }

    #! Reads the next block that has records after the filter; returns @ref nothing at the end of the search
    private:internal *hash<auto> readBlock() {
        # without a function for its records, a search has none
        while (get_records) {
            auto results = TypeScriptActionDataProviderBase::execAsyncValueArgs(
                # in a tenant's call, the provider says that the call is the runner's
                prov instanceof TenantRecordProvider ? prov : prov.getLogger(), get_records,
                (cctx, block_size));
            if (!results || !results.firstValue().size()) {
                # the end of the search; an empty hash would count as a record
                return;
            }
            # apply generic filter if necessary
            if (!where_exp) {
                return results;
            }
            # apply generic filtering
            hash<auto> new_results;
            foreach hash<auto> record in (results.contextIterator()) {
                if (AbstractDataProvider::evalGenericExpression(record, where_exp)) {
                    if (!new_results) {
                        new_results = map {$1: ()}, keys record;
                    }
                    # each value is one element: a list would be joined to the column, and an empty one would have no place
                    map new_results{$1.key} += ($1.value,), record.pairIterator();
                }
            }
            if (!new_results.firstValue()) {
                continue;
            }
            return new_results;
        }
    }
}
}
