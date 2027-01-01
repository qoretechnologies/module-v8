# -*- mode: qore; indent-tabs-mode: nil -*-
#! Qore TypeScriptActionInterface module definition

/*  TypeScriptBulkRecordProxyInterface.qc Copyright 2024 - 2026 Qore Technologies, s.r.o.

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
#! Interface for proxued bulk record operations for TypeScript app search actions
public class TypeScriptBulkRecordProxyInterface inherits AbstractDataProviderBulkRecordInterface {
    public {
    }

    private:internal {
        TypeScriptActionRecordBasedDataProvider prov;
        string id;
        *JavaScriptProgramProxy proxy;
        *hash<auto> first_block;
        bool have_first_block;
        # the code and the text of the error that ended the search
        *hash<auto> failure;
        # True when the search has returned its last records
        bool complete;
    }

    #! Creates the object from the arguments
    constructor(int block_size, TypeScriptActionRecordBasedDataProvider prov, string conn_name, hash<auto> conn_opts,
            *hash<DataProviderExpression> where_cond, hash<auto> search_options, *hash<DataContextInfo> options,
            *date call_limit)
            : AbstractDataProviderBulkRecordInterface(block_size, remove search_options.requires_result,
                remove search_options.max_records) {
        self.prov = prov;
        # generate unique request ID
        id = UUID::get();
        # pass getBlockSize() so max_records clamping (max_records + 1) limits page collection in the child process
        hash<auto> rv = TsaiProcessState::server.searchRecords(prov.app, id, conn_name, conn_opts, getBlockSize(),
            where_cond, search_options, options, call_limit);
        first_block = rv.rv;
        proxy = rv.proxy;
        # the child doesn't write the warning: the provider's logger is here
        if (rv.repeated) {
            TSAI::warnRepeatedPage(prov, rv.repeated);
        }
        have_first_block = True;
        # a search ends with an empty block; it can have no proxy although it has more records, as the proxies are
        # deleted with the process server, which can be stopped at any time
        complete = !first_block.firstValue().lsize();
    }

    destructor() {
        release();
    }

    #! Returns the record description, if available
    *hash<string, AbstractDataField> getRecordType() {
        return prov.getRecordType();
    }

    #! Returns a hash of lists (or constant values) according to the block size or @ref nothing if no more data is available
    /** @return a hash of lists (or constant values) according to the block size or @ref nothing if no more data is
        available

        @throw INVALID-ITERATOR the iterator is not pointing at a valid element
        @throw SEARCH-ERROR the process server was stopped before the search returned its last records
        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code; the search goes on

        @note
        - This call moves the internal record pointer forward, therefore multiple calls of this methods will
          return different results as long as data is available
        - The first hash key must be assigned to a list and cannot be assigned to a constant value
        - After an error in fetching or filtering a block, every further call raises an error with the same code
          without asking the helper process; \c MAX-RECORDS-EXCEEDED and \c NO-DATA are not kept, and a search is for
          one caller at a time; see TypeScriptBulkRecordInterface::getValueImpl()
    */
    *hash<auto> getValueImpl() {
        # before all other checks, so that an error is never followed by the end of the search
        if (failure) {
            TSAI::throwSearchFailure(failure);
        }
        if (have_first_block) {
            remove have_first_block;
            *hash<auto> block = remove first_block;
            # an empty hash would count as a record
            return block.firstValue().lsize() ? block : NOTHING;
        }
        if (complete) {
            return;
        }
        # the proxies are deleted with the process server
        if (!proxy) {
            throw "SEARCH-ERROR", sprintf("Search %y was interrupted as the process server was stopped", id);
        }
        # the proxy refuses such a caller: checked before the search counts as failed
        TsaiProcessState::checkHostScope("use a TypeScript action program proxy");
        *hash<auto> rv;
        # the search counts as failed until the block is there; see TypeScriptBulkRecordInterface::getValueImpl()
        failure = TSAI::SearchEndedError;
        try {
            *int repeated;
            rv = proxy.getRecords(id, \repeated);
            remove failure;
            # the child doesn't write the warning: the provider's logger is here
            if (repeated) {
                TSAI::warnRepeatedPage(prov, repeated);
            }
        } catch (hash<ExceptionInfo> ex) {
            defer_thread_cancel(sub () {
                failure = TSAI::getSearchFailure(ex);
            });
            rethrow;
        }
        if (!rv.firstValue().lsize()) {
            complete = True;
            TSAI::info("Search %y complete", id);
            release();
            # an empty hash would count as a record
            return;
        }
        return rv;
    }

    #! Gives the proxy back to the pool, once: at the end of the search or when the object is destroyed
    private:internal release() {
        if (proxy) {
            TSAI::info("Releasing search %y", id);
            # nothing can raise an exception between the two: the pool gets the proxy back whatever the release raises
            TsaiProcessState::server.releaseSearch(remove proxy, id);
        }
    }
}

#! A search of the main system's own code, which a sandbox governs, in the process server
/** The class is not public: only the module makes searches with it (TenantActionRunner::searchHost()).  The functions
    call the server as trusted code; the search itself is not visible to the code that reads the records.
*/
class HostBulkRecordInterface inherits AbstractDataProviderBulkRecordInterface {
    private:internal {
        TypeScriptActionRecordBasedDataProvider prov;
        code next_block;
        code release;
    }

    constructor(TypeScriptActionRecordBasedDataProvider prov, int block_size, code next_block, code release)
            : AbstractDataProviderBulkRecordInterface(block_size) {
        self.prov = prov;
        self.next_block = next_block;
        self.release = release;
    }

    destructor() {
        # nothing to release if the constructor has failed
        if (release) {
            release();
        }
    }

    #! Returns the record description, if available
    *hash<string, AbstractDataField> getRecordType() {
        return prov.getRecordType();
    }

    #! Returns the next records
    *hash<auto> getValueImpl() {
        return next_block();
    }
}
}
