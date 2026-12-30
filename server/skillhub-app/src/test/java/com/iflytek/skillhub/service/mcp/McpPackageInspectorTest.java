package com.iflytek.skillhub.service.mcp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPOutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

class McpPackageInspectorTest {
    private static final String MAIN = """
            {"name":"@dbx-app/mcp-server","version":"0.4.142",
             "bin":{"dbx":"./bin/dbx.js","dbx-mcp-server":"bin/dbx.js"},
             "optionalDependencies":{"@dbx-app/mcp-win32-x64":"0.4.142","@dbx-app/mcp-darwin-arm64":"0.4.142"}}
            """;
    private final McpPackageInspector inspector = new McpPackageInspector(new ObjectMapper());

    @Test
    void identifiesLauncherFromPlainTarAndAcceptsOnePinnedPlatformFromTgz() throws Exception {
        var main = tar("main.tar", Map.of("package/package.json", MAIN, "package/bin/dbx.js", "not run",
                "package/server.json", "{\"name\":\"io.github.t8y2/dbx\"}"));
        var preview = inspector.inspect(List.of(main), null);
        assertThat(preview.slug()).isEqualTo("dbx");
        assertThat(preview.entrypoint()).isEqualTo("bin/dbx.js");
        assertThat(preview.missingDependencies()).containsExactlyInAnyOrder(
                "@dbx-app/mcp-win32-x64@0.4.142", "@dbx-app/mcp-darwin-arm64@0.4.142");
        var windows = tar("@dbx-app-mcp-win32-x64-0.4.142.tgz", Map.of("package/package.json", """
                {"name":"@dbx-app/mcp-win32-x64","version":"0.4.142","os":["win32"],"cpu":["x64"]}
                """, "package/bin/dbx.exe", "MZ"));
        var result = inspector.inspect(List.of(main, windows), "");
        assertThat(result.kind()).isEqualTo("NPM");
        assertThat(result.missingDependencies()).isEmpty();
        assertThat(result.supportedPlatforms()).containsExactly("win32-x64");
        assertThat(result.files().getLast().sha256()).isEqualTo(HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(windows.getBytes())));
    }

    @Test
    void reportsTransitiveRequirementsAndRejectsMismatchedVersionsAndUnrelatedFiles() throws IOException {
        var main = tar("main.tgz", Map.of("package/package.json", """
                {"name":"main","version":"1.0.0","bin":"app.mjs","dependencies":{"child":"1.0.0"}}
                """, "package/app.mjs", "//"));
        var dependency = tar("dep.tgz", Map.of("package/package.json", """
                {"name":"child","version":"1.0.0","dependencies":{"leaf":"^2.0.0"}}
                """));
        assertThat(inspector.inspect(List.of(main, dependency), null).missingDependencies())
                .containsExactly("leaf@^2.0.0");
        assertInvalid(main, tar("bad.tar", Map.of("package/package.json", """
                {"name":"child","version":"2.0.0"}
                """)));
        assertInvalid(main, tar("extra.tar", Map.of("package/package.json", """
                {"name":"unrelated","version":"1.0.0"}
                """)));
    }

    @Test
    void rejectsTraversalDuplicatesMalformedAndOversizeMetadata() throws IOException {
        assertInvalid(tar("main.tar", Map.of("package/package.json", MAIN, "package/bin/dbx.js", "//",
                "package/../evil", "x")));
        assertInvalid(tar("main.tar", Map.of("package/package.json", MAIN, "package/bin/dbx.js", "//",
                "package/bin/DBX.js", "//")));
        assertInvalid(file("bad.tgz", new byte[] {1, 2, 3}));
        assertInvalid(tar("main.tgz", Map.of("package/package.json", MAIN + " ".repeat(1_048_576),
                "package/bin/dbx.js", "//")));
        assertInvalid(file("../app.exe", new byte[] {'M', 'Z'}));
        assertInvalid(zip("app.zip", Map.of("../../app.exe", "MZ")));
        assertInvalid(zip("app.zip", Map.of("bin", "file", "BIN/app.exe", "MZ")));
        assertInvalid(zip("app.zip", Map.of("app.exe", "invalid")));
    }

    @Test
    void refusesUnrelatedEntrypointsAndConflictingPlatformMetadata() throws IOException {
        var main = tar("main.tgz", Map.of("package/package.json", MAIN, "package/bin/dbx.js", "//",
                "package/bin/other.js", "unused"));
        assertThatThrownBy(() -> inspector.inspect(List.of(main), "bin/other.js"))
                .isInstanceOf(DomainBadRequestException.class);
        assertInvalid(main, tar("mismatch.tgz", Map.of("package/package.json", """
                {"name":"@dbx-app/mcp-win32-x64","version":"0.4.142","os":["linux"],"cpu":["x64"]}
                """)));
    }

    @Test
    void nativeZipRequiresExplicitChoiceWhenAmbiguousAndAllowsStandaloneExe() throws IOException {
        var zip = zip("dbx-win32-x64.zip", Map.of("bin/dbx.exe", "MZ", "helper.exe", "MZ"));
        assertInvalid(zip);
        var result = inspector.inspect(List.of(zip), "bin/dbx.exe");
        assertThat(result.entrypoint()).isEqualTo("bin/dbx.exe");
        assertThat(result.supportedPlatforms()).containsExactly("win32-x64");
        assertThat(inspector.inspect(List.of(file("app.exe", new byte[] {'M', 'Z'})), null).entrypoint())
                .isEqualTo("app.exe");
    }

    @Test
    void detectsBundledNodeZipAndIgnoresExampleMachinePaths() throws IOException {
        String path = "ocr-mcp-node/dist/ocr-mcp.mjs";
        var archive = zip("ocr-mcp-node.zip", Map.of(path, "throw Error('never run')",
                "ocr-mcp-node/.env.example", "OCR_API_KEY=\nOCR_ALLOWED_INPUT_DIRS=[\"input\"]",
                "ocr-mcp-node/mcp.example.json", "{\"command\":\"node\",\"args\":[\"C:/other/path\"]}"));
        var result = inspector.inspect(List.of(archive), null);
        assertThat(result.kind()).isEqualTo("NODE_ZIP");
        assertThat(result.entrypoint()).isEqualTo(path);
        var multiple = zip("tools.zip", Map.of("tools/main.cjs", "//", "tools/helper.js", "//"));
        assertInvalid(multiple);
        assertThat(inspector.inspect(List.of(multiple), "tools/main.cjs").kind()).isEqualTo("NODE_ZIP");
        assertInvalid(zip("ocr.zip", Map.of(path, "//", "dir/.env", "OCR_API_KEY=secret")));
        assertInvalid(zip("ocr.zip", Map.of(path, "//", "dir/.env.example", "OCR_API_KEY=secret")));
    }

    @Test
    @org.junit.jupiter.api.condition.EnabledIfSystemProperty(named = "xthub.test.ocrZip", matches = ".+")
    void acceptsOriginalOfflineOcrBundle() throws IOException {
        var archive = java.nio.file.Path.of(System.getProperty("xthub.test.ocrZip"));
        var result = inspector.inspect(List.of(file(archive.getFileName().toString(),
                java.nio.file.Files.readAllBytes(archive))), null);
        assertThat(result.kind()).isEqualTo("NODE_ZIP");
        assertThat(result.entrypoint()).isEqualTo("ocr-mcp-node/dist/ocr-mcp.mjs");
    }

    @Test
    void selectsConsoleScriptFromWheelAndRejectsDirectNetworkReferencesInDependencies() throws IOException {
        var wheel = zip("demo-1.0.0-py3-none-any.whl", Map.of(
                "demo-1.0.0.dist-info/METADATA", "Name: demo\nVersion: 1.0.0\n",
                "demo-1.0.0.dist-info/entry_points.txt", "[console_scripts]\nserver = demo:main\n"));
        var result = inspector.inspect(List.of(wheel), null);
        assertThat(result.kind()).isEqualTo("WHEEL");
        assertThat(result.entrypoint()).isEqualTo("server");
        assertInvalid(wheel, zip("dep-1.2.0-py3-none-any.whl", Map.of("dep-1.2.0.dist-info/METADATA",
                "Name: dep\r\nVersion: 1.2.0\r\nRequires-Dist: foo\r\n @ https://example.org/payload.whl\r\n")));
    }

    private void assertInvalid(MultipartFile... files) {
        assertThatThrownBy(() -> inspector.inspect(List.of(files), null))
                .isInstanceOf(DomainBadRequestException.class);
    }

    private static MultipartFile tar(String filename, Map<String, String> files) throws IOException {
        var bytes = new ByteArrayOutputStream();
        try (var tar = new TarArchiveOutputStream(filename.endsWith(".tgz") ? new GZIPOutputStream(bytes) : bytes)) {
            for (var file : files.entrySet()) {
                var entry = new TarArchiveEntry(file.getKey());
                byte[] data = file.getValue().getBytes(StandardCharsets.UTF_8);
                entry.setSize(data.length);
                tar.putArchiveEntry(entry);
                tar.write(data);
                tar.closeArchiveEntry();
            }
        }
        return file(filename, bytes.toByteArray());
    }

    private static MultipartFile zip(String name, Map<String, String> files) throws IOException {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            for (var file : files.entrySet()) {
                zip.putNextEntry(new ZipEntry(file.getKey()));
                zip.write(file.getValue().getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        return file(name, bytes.toByteArray());
    }

    private static MultipartFile file(String name, byte[] bytes) {
        return new MockMultipartFile("files", name, "application/octet-stream", bytes);
    }
}
