package com.iflytek.skillhub.service.mcp;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.domain.namespace.SlugValidator;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.dto.mcp.McpLocalPackage;
import com.iflytek.skillhub.dto.mcp.McpLocalPackage.PackageFile;
import org.apache.commons.compress.archivers.tar.TarArchiveEntry;
import org.apache.commons.compress.archivers.zip.ZipFile;
import org.springframework.stereotype.Component;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Queue;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import java.util.zip.CRC32;
import java.util.zip.CheckedInputStream;
import java.util.zip.GZIPInputStream;

/** Inspects untrusted package data without extracting paths, launching tools or resolving remote dependencies. */
@Component
public class McpPackageInspector {
    private static final int MAX_MANIFEST = 1024 * 1024;
    private static final Pattern PACKAGE_NAME = Pattern.compile("(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*");
    private static final Pattern PIN = Pattern.compile("\\d+\\.\\d+\\.\\d+(?:[-+][a-zA-Z0-9.+-]+)?");
    private static final Pattern PLATFORM = Pattern.compile(
            "(?:^|[-_])(win32|windows|darwin|linux|freebsd)[-_](x64|arm64|ia32|arm|riscv64)(?:[-_.]|$)");
    private static final Pattern WHEEL = Pattern.compile(
            "([\\w.]+)-([\\w.+]+)-(?:\\d[\\w.]*-)?[\\w.]+-[\\w.]+-[\\w.]+\\.whl");
    private static final Pattern UNSAFE_SEGMENT = Pattern.compile(
            "(?is)(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\\..*)?|.*[. ]|.*[\\p{Cntrl}\\\\:*?\"<>|\\uFFFD].*");
    private final ObjectMapper mapper;

    public McpPackageInspector(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public McpLocalPackage inspect(List<MultipartFile> files, String entrypoint) throws IOException {
        check(files != null && !files.isEmpty() && files.size() <= 64);
        Set<String> names = new HashSet<>();
        long remaining = 100L * 1024 * 1024;
        for (MultipartFile file : files) {
            String name = file.getOriginalFilename();
            check(name != null && name.matches("[@a-zA-Z0-9_][@a-zA-Z0-9_.+!-]{0,237}")
                    && names.add(name.toLowerCase(Locale.ROOT)) && file.getSize() > 0);
            safePath(name);
            remaining -= file.getSize();
            check(remaining >= 0);
        }
        String requested = entrypoint == null ? "" : entrypoint.trim();
        if (!requested.isBlank()) safePath(requested);
        String first = files.getFirst().getOriginalFilename().toLowerCase(Locale.ROOT);
        Budget budget = new Budget();
        try {
            McpLocalPackage result;
            if (first.endsWith(".whl")) {
                result = wheels(files, requested, budget);
            } else if (first.endsWith(".exe") || first.endsWith(".zip")) {
                check(files.size() == 1);
                result = standalonePackage(files.getFirst(), requested, budget);
            } else {
                result = npm(files, requested, budget);
            }
            check(!result.displayName().isBlank() && result.displayName().length() <= 200);
            return result;
        } catch (IOException | IllegalArgumentException ex) {
            throw new DomainBadRequestException("error.mcp.packageInvalid");
        }
    }

    private McpLocalPackage npm(List<MultipartFile> uploads, String requested, Budget budget) throws IOException {
        Map<String, PackageFile> packages = new LinkedHashMap<>();
        Map<String, JsonNode> manifests = new LinkedHashMap<>();
        String entrypoint = null, displayName = null, slug = null;
        for (MultipartFile upload : uploads) {
            Contents archive = readTar(upload, budget);
            JsonNode manifest = json(archive.metadata.get("package/package.json"));
            String name = manifest.path("name").asText("");
            String version = manifest.path("version").asText("");
            check(name.length() <= 214 && PACKAGE_NAME.matcher(name).matches() && !packages.containsKey(name));
            safePath(name);
            check(version.length() <= 128 && PIN.matcher(version).matches());
            String os = singlePlatform(manifest.path("os"));
            String cpu = singlePlatform(manifest.path("cpu"));
            var inferred = PLATFORM.matcher(name);
            if (inferred.find()) {
                check(os == null || os.equals(nodeOs(inferred.group(1))));
                check(cpu == null || cpu.equals(inferred.group(2)));
                os = nodeOs(inferred.group(1));
                cpu = inferred.group(2);
            }
            if (packages.isEmpty()) {
                Set<String> commands = new LinkedHashSet<>();
                JsonNode bin = manifest.path("bin");
                if (bin.isTextual()) commands.add(normalizeBin(bin.textValue()));
                if (bin.isObject()) bin.forEach(value -> {
                    check(value.isTextual());
                    commands.add(normalizeBin(value.textValue()));
                });
                entrypoint = select(commands, requested);
                check(archive.files.contains("package/" + entrypoint));
                String leaf = name.substring(name.lastIndexOf('/') + 1);
                displayName = slug = leaf;
                if (archive.metadata.containsKey("package/server.json")) {
                    JsonNode server = json(archive.metadata.get("package/server.json"));
                    String id = server.path("name").asText("");
                    if (!id.isBlank()) slug = id.substring(id.lastIndexOf('/') + 1);
                    if (slug.isBlank()) slug = leaf;
                    displayName = server.path("title").asText(slug);
                    if (displayName.isBlank()) displayName = slug;
                }
            }
            manifests.put(name, manifest);
            packages.put(name, describe(upload, name, version, os, cpu));
        }
        var dependencies = npmDependencies(packages, manifests);
        return new McpLocalPackage("NPM", entrypoint, List.copyOf(packages.values()), displayName, slug(slug),
                dependencies.missing(), dependencies.platforms());
    }

    private record Dependencies(List<String> missing, List<String> platforms) {}

    /** Traverse only the launcher's dependency tree. Platform variants such as DBX are alternatives. */
    private static Dependencies npmDependencies(Map<String, PackageFile> packages, Map<String, JsonNode> manifests) {
        Set<String> missing = new LinkedHashSet<>();
        Set<String> supported = new LinkedHashSet<>();
        Set<String> reachable = new LinkedHashSet<>();
        Queue<String> pending = new ArrayDeque<>();
        PackageFile main = packages.values().iterator().next();
        pending.add(main.name());
        while (!pending.isEmpty()) {
            String name = pending.remove();
            if (!reachable.add(name)) continue;
            JsonNode manifest = manifests.get(name);
            JsonNode optional = manifest.path("optionalDependencies");
            boolean platformGroup = optional.isObject() && !optional.isEmpty()
                    && optional.properties().stream().allMatch(dep -> PLATFORM.matcher(dep.getKey()).find());
            Set<String> alternatives = new LinkedHashSet<>();
            Set<String> available = new LinkedHashSet<>();
            for (String field : List.of("dependencies", "optionalDependencies")) {
                JsonNode dependencies = manifest.path(field);
                check(dependencies.isMissingNode() || dependencies.isObject());
                for (var item : dependencies.properties()) {
                    String key = item.getKey();
                    String spec = item.getValue().asText("");
                    check(item.getValue().isTextual() && key.length() <= 214 && PACKAGE_NAME.matcher(key).matches()
                            && spec.matches("[a-zA-Z0-9~^*><=|. +_-]{1,128}"));
                    if (field.equals("dependencies") && optional.has(key)) continue;
                    PackageFile dependency = packages.get(key);
                    if (dependency == null) {
                        if (!optional.has(key)) missing.add(key + "@" + spec);
                        else if (platformGroup) alternatives.add(key + "@" + spec);
                        check(missing.size() + alternatives.size() <= 256);
                        continue;
                    }
                    // The installer checks complete semver ranges. Catch mismatched pins before review.
                    if (PIN.matcher(spec).matches()) check(dependency.version().equals(spec));
                    pending.add(key);
                    if (platformGroup && optional.has(key)) available.add(platform(dependency));
                }
            }
            if (platformGroup) {
                if (available.isEmpty()) missing.addAll(alternatives);
                else if (supported.isEmpty()) supported.addAll(available);
                else {
                    supported.retainAll(available);
                    check(!supported.isEmpty());
                }
            }
        }
        check(reachable.size() == packages.size());
        if (main.os() != null && main.cpu() != null) {
            check(supported.isEmpty() || supported.contains(platform(main)));
            supported = Set.of(platform(main));
        }
        return new Dependencies(List.copyOf(missing), List.copyOf(supported));
    }

    private JsonNode json(String text) throws IOException {
        check(text != null);
        JsonNode node = mapper.reader().with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).readTree(text);
        check(node != null && node.isObject());
        return node;
    }

    private static String normalizeBin(String value) {
        String path = value.startsWith("./") ? value.substring(2) : value;
        safePath(path);
        String base = path.substring(path.lastIndexOf('/') + 1);
        check(!base.contains(".") || base.matches(".+\\.[cm]?js"));
        return path;
    }

    private static String singlePlatform(JsonNode value) {
        if (value.isMissingNode()) return null;
        if (value.isArray() && value.size() == 1) value = value.get(0);
        check(value.isTextual() && value.textValue().matches("[a-z0-9]{1,24}"));
        return value.textValue();
    }

    private static String nodeOs(String os) {
        return "windows".equals(os) ? "win32" : os;
    }

    private static String platform(PackageFile file) {
        check(file.os() != null && file.cpu() != null);
        return file.os() + "-" + file.cpu();
    }

    private static McpLocalPackage wheels(List<MultipartFile> uploads, String requested, Budget budget) throws IOException {
        List<PackageFile> files = new ArrayList<>();
        Set<String> names = new HashSet<>();
        String entrypoint = null;
        for (MultipartFile upload : uploads) {
            var match = WHEEL.matcher(upload.getOriginalFilename());
            check(match.matches());
            String name = match.group(1), version = match.group(2);
            check(names.add(name.toLowerCase(Locale.ROOT).replaceAll("[._]+", "-")));
            String prefix = name + "-" + version + ".dist-info/";
            Contents archive = readZip(upload, budget, prefix);
            String metadata = archive.metadata.get(prefix + "METADATA");
            check(metadata != null);
            // pip --no-index still follows direct references. Never distribute them as an offline install.
            String headers = metadata.replace("\r\n", "\n").replace('\r', '\n')
                    .split("\n\n", 2)[0].replaceAll("\n[ \\t]+", " ");
            headers.lines().filter(line -> line.toLowerCase(Locale.ROOT).startsWith("requires-dist:"))
                    .forEach(line -> check(!line.contains("@") && !line.contains("://")));
            if (files.isEmpty()) {
                Set<String> scripts = new LinkedHashSet<>();
                String section = "";
                for (String line : archive.metadata.getOrDefault(prefix + "entry_points.txt", "").lines().toList()) {
                    line = line.trim();
                    if (line.startsWith("[")) section = line;
                    else if (section.equals("[console_scripts]") && line.contains("=") && !line.startsWith("#")) {
                        String command = line.substring(0, line.indexOf('=')).trim();
                        check(command.matches("[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}"));
                        scripts.add(command);
                    }
                }
                entrypoint = select(scripts, requested);
            }
            files.add(describe(upload, name, version, null, null));
        }
        String name = files.getFirst().name();
        return new McpLocalPackage("WHEEL", entrypoint, List.copyOf(files), name, slug(name), List.of(), List.of());
    }

    private static McpLocalPackage standalonePackage(MultipartFile upload, String requested, Budget budget) throws IOException {
        String filename = upload.getOriginalFilename();
        String name = filename.substring(0, filename.length() - 4);
        String os = null, cpu = null;
        String entrypoint;
        if (filename.toLowerCase(Locale.ROOT).endsWith(".exe")) {
            try (InputStream input = upload.getInputStream()) {
                check(input.read() == 'M' && input.read() == 'Z');
            }
            entrypoint = select(Set.of(filename), requested);
        } else {
            Contents archive = readZip(upload, budget, null);
            // Preserve the native default when ZIPs also contain auxiliary JS resources.
            if (archive.executables.isEmpty() || archive.nodeScripts.contains(requested)) {
                entrypoint = select(archive.nodeScripts, requested);
                return new McpLocalPackage("NODE_ZIP", entrypoint, List.of(describe(upload, name, "", null, null)),
                        name, slug(name), List.of(), List.of());
            }
            entrypoint = select(archive.executables, requested);
        }
        if (entrypoint.toLowerCase(Locale.ROOT).endsWith(".exe")) os = "win32";
        var inferred = PLATFORM.matcher(filename.toLowerCase(Locale.ROOT));
        if (inferred.find()) {
            check(os == null || os.equals(nodeOs(inferred.group(1))));
            os = nodeOs(inferred.group(1));
            cpu = inferred.group(2);
        }
        PackageFile file = describe(upload, name, "", os, cpu);
        return new McpLocalPackage("NATIVE", entrypoint, List.of(file), name, slug(name), List.of(),
                cpu == null ? List.of() : List.of(platform(file)));
    }

    private static String select(Set<String> choices, String requested) {
        if (requested.isEmpty() && choices.size() == 1) return choices.iterator().next();
        check(choices.contains(requested));
        return requested;
    }

    private static String slug(String name) {
        String slug = SlugValidator.normalize(name);
        if (slug.isBlank()) return "mcp-server";
        if (slug.length() > 64) slug = slug.substring(0, 64).replaceFirst("-$", "");
        return SlugValidator.isValid(slug) ? slug : "mcp-" + slug;
    }

    private static PackageFile describe(MultipartFile file, String name, String version, String os, String cpu)
            throws IOException {
        try (var input = new DigestInputStream(file.getInputStream(), MessageDigest.getInstance("SHA-256"))) {
            check(input.transferTo(OutputStream.nullOutputStream()) == file.getSize());
            return new PackageFile(file.getOriginalFilename(), HexFormat.of().formatHex(input.getMessageDigest().digest()),
                    file.getSize(), name, version, os, cpu);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Shared across all archives in a single submission, including metadata and directory entries. */
    private static final class Budget {
        int entries = 20_000;
        long bytes = 512L * 1024 * 1024;
        int metadata = 8 * MAX_MANIFEST;

        void reserve(long length) {
            check(--entries >= 0 && length >= 0 && length <= bytes);
            bytes -= length;
        }
    }

    private static final class Contents {
        final Set<String> files = new HashSet<>();
        final Set<String> paths = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
        final Set<String> executables = new LinkedHashSet<>();
        final Set<String> nodeScripts = new LinkedHashSet<>();
        final Map<String, String> metadata = new LinkedHashMap<>();

        void register(String path, boolean directory) {
            if (directory && path.endsWith("/")) path = path.substring(0, path.length() - 1);
            safePath(path);
            check(paths.add(path));
            if (!directory) files.add(path);
        }

        void checkParents() {
            Set<String> regular = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
            regular.addAll(files);
            for (String path : paths) {
                for (int i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) {
                    check(!regular.contains(path.substring(0, i)));
                }
            }
        }

        void capture(String path, InputStream input, long size, Budget budget) throws IOException {
            check(size <= MAX_MANIFEST && (budget.metadata -= (int) size) >= 0);
            byte[] bytes = input.readNBytes((int) size);
            check(bytes.length == size);
            metadata.put(path, new String(bytes, StandardCharsets.UTF_8));
        }
    }

    /** Only portable npm tar records are needed. Reject extended headers before they can allocate or override paths. */
    private static Contents readTar(MultipartFile upload, Budget budget) throws IOException {
        String filename = upload.getOriginalFilename().toLowerCase(Locale.ROOT);
        boolean gzip = filename.endsWith(".tgz") || filename.endsWith(".tar.gz");
        check(gzip || filename.endsWith(".tar"));
        Contents result = new Contents();
        try (InputStream raw = upload.getInputStream(); InputStream input = gzip ? new GZIPInputStream(raw) : raw) {
            byte[] header = new byte[512];
            byte[] zero = new byte[512];
            boolean end = false;
            int read;
            while ((read = input.readNBytes(header, 0, header.length)) != 0) {
                check(read == 512);
                if (Arrays.equals(header, zero)) {
                    end = true;
                    budget.reserve(512);
                    continue;
                }
                check(!end && (header[156] == 0 || header[156] == '0' || header[156] == '5'));
                TarArchiveEntry entry = new TarArchiveEntry(header);
                String path = entry.getName();
                check(entry.isCheckSumOK() && (path.startsWith("package/") || (entry.isDirectory() && path.equals("package"))));
                budget.reserve(entry.getSize());
                result.register(path, entry.isDirectory());
                if (entry.isDirectory()) check(entry.getSize() == 0);
                else if (path.equals("package/package.json") || path.equals("package/server.json")) {
                    result.capture(path, input, entry.getSize(), budget);
                } else input.skipNBytes(entry.getSize());
                input.skipNBytes((512 - entry.getSize() % 512) % 512);
            }
            check(end);
        }
        result.checkParents();
        return result;
    }

    /** Inspect central-directory attributes (especially symlinks) and check actual sizes without extracting entries. */
    private static Contents readZip(MultipartFile upload, Budget budget, String wheelPrefix) throws IOException {
        Contents result = new Contents();
        Path temp = Files.createTempFile("xthub-mcp-", ".zip");
        try {
            try (InputStream input = upload.getInputStream()) {
                Files.copy(input, temp, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            }
            // Commons Compress eagerly builds per-entry objects. Check the count with the JDK index first.
            try (var index = new java.util.zip.ZipFile(temp.toFile())) {
                check(index.size() > 0 && index.size() <= budget.entries);
            }
            try (var zip = ZipFile.builder().setPath(temp).setUseUnicodeExtraFields(false).get()) {
                var entries = zip.getEntries();
                while (entries.hasMoreElements()) {
                    var entry = entries.nextElement();
                    String path = entry.getName();
                    check(Arrays.equals(entry.getRawName(), path.getBytes(StandardCharsets.UTF_8)));
                    int type = entry.getUnixMode() & 0170000;
                    check(zip.canReadEntryData(entry) && (entry.getMethod() == 0 || entry.getMethod() == 8)
                            && (type == 0 || type == (entry.isDirectory() ? 0040000 : 0100000)));
                    budget.reserve(entry.getSize());
                    result.register(path, entry.isDirectory());
                    if (entry.isDirectory()) {
                        check(entry.getSize() == 0);
                        continue;
                    }
                    try (var input = new CheckedInputStream(zip.getInputStream(entry), new CRC32())) {
                        String leaf = path.substring(path.lastIndexOf('/') + 1).toLowerCase(Locale.ROOT);
                        if (wheelPrefix == null && (leaf.equals(".env") || leaf.startsWith(".env."))) {
                            check(leaf.endsWith(".example"));
                            result.capture(path, input, entry.getSize(), budget);
                            checkEnvironmentExample(result.metadata.get(path));
                        } else if (wheelPrefix != null && (path.equals(wheelPrefix + "METADATA")
                                || path.equals(wheelPrefix + "entry_points.txt"))) {
                            result.capture(path, input, entry.getSize(), budget);
                        } else {
                            if (wheelPrefix != null) check(!path.endsWith(".dist-info/METADATA"));
                            long remaining = entry.getSize();
                            if (wheelPrefix == null && path.toLowerCase(Locale.ROOT).endsWith(".exe")) {
                                check(input.read() == 'M' && input.read() == 'Z');
                                remaining -= 2;
                                result.executables.add(path);
                            } else if (wheelPrefix == null && path.matches(".+\\.[cm]?js") && remaining > 0) {
                                if (!("/" + path).contains("/node_modules/")) result.nodeScripts.add(path);
                            } else if (wheelPrefix == null && (entry.getUnixMode() & 0111) != 0 && remaining > 0) {
                                result.executables.add(path);
                            }
                            input.skipNBytes(remaining);
                        }
                        check(input.read() == -1 && input.getChecksum().getValue() == entry.getCrc());
                    }
                }
            }
        } finally {
            Files.deleteIfExists(temp);
        }
        result.checkParents();
        return result;
    }

    private static void checkEnvironmentExample(String example) {
        for (String line : example.lines().toList()) {
            String setting = line.strip();
            if (setting.isEmpty() || setting.startsWith("#")) continue;
            int equals = setting.indexOf('=');
            check(equals > 0);
            String key = setting.substring(0, equals).strip().toUpperCase(Locale.ROOT);
            if (key.matches(".*(KEY|SECRET|PASSWORD|TOKEN|CREDENTIAL|AUTHORIZATION).*")) {
                String value = setting.substring(equals + 1).strip();
                check(value.isEmpty() || value.equals("\"\"") || value.equals("''"));
            }
        }
    }

    private static void safePath(String path) {
        check(!path.isBlank() && path.length() <= 512);
        for (String part : path.split("/", -1)) {
            check(!part.isBlank() && part.length() <= 255 && !UNSAFE_SEGMENT.matcher(part).matches());
        }
    }

    private static void check(boolean valid) {
        if (!valid) throw new DomainBadRequestException("error.mcp.packageInvalid");
    }
}
