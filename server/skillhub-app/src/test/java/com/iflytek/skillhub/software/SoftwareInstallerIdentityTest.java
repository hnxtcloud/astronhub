package com.iflytek.skillhub.software;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.domain.software.SoftwarePackageFormat;
import com.iflytek.skillhub.domain.software.SoftwarePackageRevision;
import com.iflytek.skillhub.domain.software.SoftwareTargetArch;
import com.iflytek.skillhub.domain.software.SoftwareTargetOs;
import com.iflytek.skillhub.repository.SoftwarePresentationMapper;
import org.junit.jupiter.api.Test;

class SoftwareInstallerIdentityTest {
    private SoftwarePackageRevision revision(SoftwarePackageFormat format) {
        return new SoftwarePackageRevision(1L, 2L, 1, SoftwareTargetOs.WINDOWS, SoftwareTargetArch.X86_64,
                null, "example", format, "1.0.0", null, "example.exe", "a".repeat(64), 32L, "key", "owner");
    }

    @Test
    void onlyDeclaredNativeExecutablesOfferTheWizard() {
        var pkg = revision(SoftwarePackageFormat.EXE);
        assertThat(SoftwarePresentationMapper.toPackage(pkg).supportedModes()).containsExactly("download-only");
        pkg.declareInstaller("portable", null);
        assertThat(SoftwarePresentationMapper.toPackage(pkg).supportedModes()).doesNotContain("interactive");
        pkg.declareInstaller("inno", "Demo_is1");
        pkg.confirm("admin");
        var view = SoftwarePresentationMapper.toPackage(pkg, false);
        assertThat(view.installer()).isEqualTo("inno");
        assertThat(view.productKey()).isEqualTo("Demo_is1");
        assertThat(view.supportedModes()).containsExactly("download-only", "unattended", "interactive");
        assertThat(view.confirmedBy()).isNull();
        assertThatThrownBy(() -> pkg.declareInstaller("nsis", "Demo")).isInstanceOf(DomainConflictException.class);
    }

    @Test
    void rejectsUntrustedOrAmbiguousProductKeys() {
        var pkg = revision(SoftwarePackageFormat.EXE);
        assertThatThrownBy(() -> pkg.declareInstaller("nsis", null)).isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> pkg.declareInstaller("inno", "path/to/key")).isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> pkg.declareInstaller("portable", "Demo")).isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> revision(SoftwarePackageFormat.MSI).declareInstaller("portable", null))
                .isInstanceOf(DomainBadRequestException.class);
    }
}
