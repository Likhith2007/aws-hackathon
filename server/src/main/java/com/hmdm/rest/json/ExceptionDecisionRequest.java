package com.hmdm.rest.json;

import java.io.Serializable;

/** Optional body for approve/reject of a policy exception — carries the approver's note. */
public class ExceptionDecisionRequest implements Serializable {
    private static final long serialVersionUID = 1L;

    private String note;

    public String getNote() { return note; }
    public void setNote(String note) { this.note = note; }
}
