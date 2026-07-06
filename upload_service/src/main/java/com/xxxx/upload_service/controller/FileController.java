package com.xxxx.upload_service.controller;

import com.xxxx.upload_service.model.response.UploadResponse;
import com.xxxx.upload_service.service.FileService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import java.io.InputStream;
@RestController
@RequestMapping("/file")
public class FileController {

    @Autowired
    private FileService fileService;

    @PutMapping(value="/upload",
    consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> upload(@RequestParam("file") MultipartFile file) throws Exception {
        String objectName = fileService.upload(file);

        return ResponseEntity.ok(
                new UploadResponse(
                        file.getOriginalFilename(),
                        objectName,
                        file.getSize()
                )
        );
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<?> handleBadRequest(IllegalArgumentException e) {
        return ResponseEntity.badRequest().body(e.getMessage());
    }

    @GetMapping("/download/{objectName}")
    public ResponseEntity<?> download(@PathVariable String objectName) throws Exception {
        InputStream inputStream = fileService.download(objectName);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"" + objectName + "\"")
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .body(new InputStreamResource(inputStream));
    }

    @DeleteMapping("/{objectName}")
    public ResponseEntity<?> delete(@PathVariable String objectName) throws Exception {
        fileService.delete(objectName);
        return ResponseEntity.noContent().build();
    }
}
