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
        # the fields of the record type, with no value, for the records that where_exp is applied to
        *hash<auto> type_fields;
        # the code and the text of the error that ended the search
        *hash<auto> failure;
        # records already read (and filtered, if where_exp is set) that did not fit into the previous block
        *hash<auto> leftover;
        # index of the first unread record in leftover
        int leftover_pos = 0;
        # True once the app has returned an empty page or repeated a short page unchanged
        bool exhausted = False;
        # the previous short raw page from the app, to stop an app that returns one short page on every call
        *hash<auto> prev_short_page;
        # True if the number of records of a short page given again is kept instead of written (keepRepeatedPage())
        bool keep_repeated;
        # the number of records of the short page given again that ended the search, if it is kept
        *int repeated_page;
    }

    #! Creates the object from the arguments
    /** @param block_size the number of records in a block
        @param prov the data provider of the table
        @param get_records the function of the app that returns the next page or block
        @param cctx the context of the search
        @param where_exp the search criteria, if the app does not apply them itself
        @param search_options the search options
        @param call_limit the time limit of each call to the app's \c get_records function (collecting one block may
        take several calls when an app returns short pages or when \c where_exp filters records out, each call with its
        own limit); if not given, the module's call time limit applies when a page is read; see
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
        if (where_exp) {
            # a page need not have every column: a record of the provider has every field of its type, as DataProvider
            # evaluates a condition for it; a field without a value is no error
            type_fields = map {$1: NOTHING}, keys prov.getRecordType();
        }
    }

    #! Has the interface keep the number of records of a short page given again, instead of writing the warning
    /** For a process that searches for another one, such as the process server: it gives the number to the other
        process, which writes the warning with the logger of its provider (see takeRepeatedPage())

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the warning is the
        host's

        @since TypeScriptActionInterface 1.6
    */
    keepRepeatedPage() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("keep the warning of a search");
        keep_repeated = True;
    }

    #! Returns the number of records of the short page given again that ended the search, and forgets it
    /** @return the number of records of the page that was dropped, if keepRepeatedPage() was called and the search
        ended so since the last call

        @throw SANDBOX-REGISTRATION-ERROR the calling code is sandboxed or acts for sandboxed code: the warning is the
        host's

        @since TypeScriptActionInterface 1.6
    */
    *int takeRepeatedPage() [dom=PROCESS_CONTROL] {
        TsaiProcessState::checkHostScope("take the warning of a search");
        return remove repeated_page;
    }

    #! Called for each page of the app that is not empty, as it arrives, before it is filtered or joined
    /** A subclass can count it and end the search with an exception; the default does nothing

        @param page the page as the app gave it

        @since TypeScriptActionInterface 1.6
    */
    private pageArrived(hash<auto> page) {
    }

    #! Returns True if a short page that the app gives again unchanged ends the search (the default)
    /** A subclass that returns False compares no page: another limit must then end an app that never gives an empty
        answer

        @since TypeScriptActionInterface 1.6
    */
    private bool repeatEndsSearch() {
        return True;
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
          AbstractDataProviderBulkRecordInterface, and are not kept here: a search that raised one of the two has ended
          and must not be continued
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
                remove leftover;
                leftover_pos = 0;
                remove prev_short_page;
            });
            rethrow;
        }
    }

    #! Reads the next block of up to block_size (or remaining limit) records; returns @ref nothing at the end of the search
    /** Collects pages from the app's \c get_records function until the requested block is full, the search's \c limit
        is reached, the app returns an empty page (\c NOTHING, \c {}, or an empty first column), or a short page is
        returned again unchanged.  Excess records when a page is larger than the remaining block space are buffered for
        the next block.
    */
    private:internal *hash<auto> readBlock() {
        # without a function for its records, a search has none
        if (!get_records) {
            return;
        }
        int wanted = limit ? min(block_size, limit - record_count) : block_size;
        bool repeat_ends_search = repeatEndsSearch();
        if (wanted <= 0) {
            return;
        }

        *hash<auto> first_page;
        *hash<auto!> collected;
        int count = 0;

        # First drain any leftover records from the previous block (leftover_pos is always >= 1)
        if (leftover) {
            int lsize = leftover.firstValue().lsize();
            int take = min(wanted, lsize - leftover_pos);
            appendPage(\collected, \count, leftover, leftover_pos, take);
            leftover_pos += take;
            if (leftover_pos >= lsize) {
                remove leftover;
                leftover_pos = 0;
            }
        }

        while (count < wanted && !exhausted) {
            # Keep ask consistent across pages of the block (wanted without a filter, block_size with a filter)
            # so a single-page app that slices to block_size still returns the same short page on repeat and
            # selective module-side filters do not shrink page sizes.
            int ask = where_exp ? block_size : wanted;
            auto results = TypeScriptActionDataProviderBase::execAsyncValueArgs(
                # in a tenant's call, the provider says that the call is the runner's
                prov instanceof TenantRecordProvider ? prov : prov.getLogger(), get_records,
                (cctx, ask));
            if (results.typeCode() != NT_HASH || !results.firstValue().lsize()) {
                # the end of the search; an empty hash would count as a record
                exhausted = True;
                remove prev_short_page;
                break;
            }
            int raw_size = results.firstValue().lsize();
            pageArrived(results);
            # If the previous page was short and the app returned the exact same page again, end the search and drop
            # the repeat.  Full pages (raw_size >= ask) are never saved as prev_short_page (and clear any prior one),
            # so a repeating full page is not compared and does not end the search.  A subclass can turn the rule off
            # (see repeatEndsSearch()).
            if (repeat_ends_search && exists prev_short_page && results === prev_short_page) {
                exhausted = True;
                remove prev_short_page;
                # the app is not given an offset, so a real second page that is the same can't be told apart from a
                # repeat: the end of the search is written to the log (qoretechnologies/qore#10000)
                if (keep_repeated) {
                    repeated_page = raw_size;
                } else {
                    TSAI::warnRepeatedPage(prov, raw_size);
                }
                break;
            }
            if (repeat_ends_search && raw_size < ask) {
                prev_short_page = results;
            } else {
                remove prev_short_page;
            }

            *hash<auto> page;
            if (!where_exp) {
                page = results;
            } else {
                page = filterPage(results);
                if (!page) {
                    # Empty filtered page in the middle: keep reading
                    continue;
                }
            }

            int psize = page.firstValue().lsize();
            int take = min(wanted - count, psize);
            if (!count && take == psize) {
                # Hold a single page without copying unless another page must be joined to it
                first_page = page;
                count = take;
            } else {
                if (first_page) {
                    int fsize = first_page.firstValue().lsize();
                    int fcount = 0;
                    appendPage(\collected, \fcount, remove first_page, 0, fsize);
                }
                appendPage(\collected, \count, page, 0, take);
                if (take < psize) {
                    leftover = page;
                    leftover_pos = take;
                }
            }
        }

        if (!count) {
            return;
        }
        return first_page ?? collected;
    }

    #! Applies where_exp to a non-empty page and returns matching records in column format, or @ref nothing if none match
    private:internal *hash<auto!> filterPage(hash<auto> results) {
        *hash<auto!> filtered;
        foreach hash<auto> record in (results.contextIterator()) {
            if (AbstractDataProvider::evalGenericExpression(type_fields + record, where_exp)) {
                if (!filtered) {
                    filtered = map {$1: cast<list<auto!>>(())}, keys record;
                }
                # push keeps each value as one element, including list values
                foreach hash<auto> i in (record.pairIterator()) {
                    push filtered{i.key}, i.value;
                }
            }
        }
        return filtered;
    }

    #! Appends take records starting at pos from page into collected, aligning differing columns and scalar values
    private:internal static appendPage(reference<*hash<auto!>> collected, reference<int> count,
            hash<auto> page, int pos, int take) {
        hash<auto!> columns = collected ?? {};
        foreach string key in (keys (columns + page)) {
            list<auto!> column = columns{key} ?? ();
            # pad a column that earlier pages did not have
            for (int i = column.size(); i < count; ++i) {
                push column, NOTHING;
            }
            auto value = page{key};
            bool is_list = value.typeCode() == NT_LIST;
            for (int i = pos; i < pos + take; ++i) {
                push column, is_list ? value[i] : value;
            }
            columns{key} = column;
        }
        collected = columns;
        count += take;
    }
}
}
