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
    }

    #! Creates the object from the arguments
    constructor(int block_size, TypeScriptActionRecordBasedDataProvider prov, string conn_name, hash<auto> conn_opts,
            *hash<DataProviderExpression> where_cond, hash<auto> search_options, *hash<DataContextInfo> options)
            : AbstractDataProviderBulkRecordInterface(block_size, remove search_options.requires_result,
                remove search_options.max_records) {
        self.prov = prov;
        # generate unique request ID
        id = UUID::get();
        hash<auto> rv = TsaiProcessState::server.searchRecords(prov.app, id, conn_name, conn_opts, block_size,
            where_cond, search_options, options);
        first_block = rv.rv;
        proxy = rv.proxy;
        have_first_block = True;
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
        if (!proxy) {
            return;
        }
        *hash<auto> rv;
        # the search counts as failed until the block is there; see TypeScriptBulkRecordInterface::getValueImpl()
        failure = TSAI::SearchEndedError;
        try {
            rv = proxy.getRecords(id);
            remove failure;
        } catch (hash<ExceptionInfo> ex) {
            defer_thread_cancel(sub () {
                failure = TSAI::getSearchFailure(ex);
            });
            rethrow;
        }
        if (!rv.firstValue().lsize()) {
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
}
