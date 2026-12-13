package com.iflytek.skillhub.domain.environment;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/** Only declarative project settings. Credentials and command lines are not profile fields. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record EnvironmentRule(
        String id, String ref, List<String> needs, String range, String agent, String from,
        String bin, Long packageId, String profile, String bearerEnv,
        boolean mandatory, boolean approvalRequired, boolean denied
) {
    private static final String SLUG = "[a-z0-9][a-z0-9._-]{0,127}(?<![.])";
    private static final Pattern RESOURCE = Pattern.compile(
            "((?:skill|plugin|mcp):@[a-z0-9][a-z0-9-]{0,63}/" + SLUG
                    + "|software:" + SLUG + "|runtime:(?:node|python|java)|tool:[a-z][a-z0-9_-]{0,63})"
                    + "(?:@[a-zA-Z0-9][a-zA-Z0-9._+-]{0,127})?");
    private static final Pattern IDENTIFIER = Pattern.compile("[a-z][a-z0-9_-]{0,63}");

    public EnvironmentRule {
        needs = needs == null ? List.of() : List.copyOf(needs);
    }

    void validate(boolean personal) {
        if (id == null || !IDENTIFIER.matcher(id).matches() || ref == null || !RESOURCE.matcher(ref).matches()
                || needs.size() > 100 || needs.stream().anyMatch(n -> !IDENTIFIER.matcher(n).matches() || n.equals(id))
                || needs.size() != Set.copyOf(needs).size()
                || (personal && (mandatory || approvalRequired || denied))
                || (denied && (mandatory || approvalRequired || !coordinate().equals(ref)))
                || (range != null && !range.matches("[a-zA-Z0-9* .<>=~^|+-]{1,128}"))
                || (agent != null && !IDENTIFIER.matcher(agent).matches())
                || (packageId != null && (packageId <= 0 || packageId > 9007199254740991L))
                || (profile != null && !profile.matches("[a-zA-Z0-9_.-]{1,128}"))
                || (bearerEnv != null && !bearerEnv.matches("[A-Za-z_][A-Za-z_0-9]{0,127}"))) {
            throw invalid();
        }
        boolean program = ref.startsWith("tool:") || ref.startsWith("runtime:");
        boolean software = ref.startsWith("software:");
        boolean mcp = ref.startsWith("mcp:");
        if ((!program && (from != null || bin != null)) || (from != null && !from.matches("software:" + SLUG))
                || (bin != null && !bin.matches("[a-zA-Z0-9_.+-]+(?:/[a-zA-Z0-9_.+-]+)*"))
                || (bin != null && (bin.length() > 256 || bin.contains("..")))
                || ((program || software) && agent != null)
                || (!program && !software && packageId != null)
                || (!denied && (mcp || ref.startsWith("plugin:")) && agent == null)
                || (!mcp && (profile != null || bearerEnv != null))) {
            throw invalid();
        }
    }

    public String coordinate() {
        var matcher = RESOURCE.matcher(ref);
        if (!matcher.matches()) {
            throw invalid();
        }
        return matcher.group(1);
    }

    public String sourceCoordinate() {
        String coordinate = coordinate();
        if (coordinate.startsWith("runtime:") || coordinate.startsWith("tool:")) {
            return from != null ? from : "software" + coordinate.substring(coordinate.indexOf(':'));
        }
        return coordinate;
    }

    static DomainBadRequestException invalid() {
        return new DomainBadRequestException("error.environment.invalid");
    }
}
