package com.xxxx.upload_service.model.response;

import lombok.*;

@Getter
@Setter
@AllArgsConstructor
public class UploadResponse {
    private String fileName;
    private String objectName;
    private long size;
}
