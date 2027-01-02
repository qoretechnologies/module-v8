# -*- mode: qore; indent-tabs-mode: nil -*-
# Copyright (C) 2026 Qore Technologies, s.r.o.
# SPDX-License-Identifier: MIT
#
# What the running Qore does with values for transient members in the data of an object

#! An object with a transient member
class TransientDataProbe inherits Serializable {
    public {
        string name = "probe";
        transient *hash<auto> value;
    }

    #! Returns True if Qore ignores such a value; otherwise it is assigned, and a value of another type is refused
    static bool isIgnored() {
        hash<SerializationInfo> data = (new TransientDataProbe()).serializeToData();
        hash<auto> classes = data._index{data._data._index}._class_data;
        string cls = (select keys classes, $1 =~ /TransientDataProbe$/)[0];
        data._index{data._data._index}._class_data{cls}.value = "text";
        try {
            TransientDataProbe probe = Serializable::deserialize(data);
            if (probe.name != "probe" || exists probe.value) {
                throw "TEST-ERROR", sprintf("unexpected object: %y", probe);
            }
            return True;
        } catch (hash<ExceptionInfo> ex) {
            if (ex.err != "RUNTIME-TYPE-ERROR") {
                rethrow;
            }
        }
        return False;
    }
}
