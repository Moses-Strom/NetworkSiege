# Virtual security advisory catalog

The Small Business Portal mirror pins a Debian 12 amd64 exercise dated July 1, 2024. Corporate Enterprise adds Ubuntu and Rocky mirrors in its own [historical exercise](#corporate-enterprise-exercises).

| Advisory | Distribution | Assessed package | Starting vulnerable build | Fixed build | Virtual maintenance |
| --- | --- | --- | --- | --- | --- |
| CVE-2024-6387 | Debian 12 Bookworm | `openssh-server` | `1:9.2p1-2+deb12u2` on `web-01` | `1:9.2p1-2+deb12u3`, already present on `soc-01` | Validate configuration, start or restart the daemon with the fixed build, and verify DNS and SSH reachability |
| CVE-2024-26585 | Debian 12 Bookworm, amd64 | Linux source package `linux`; assessed through the running kernel | Source and image version `6.1.76-1`; binary `linux-image-6.1.0-18-amd64` on `web-01` | Source and image version `6.1.85-1`; binary `linux-image-6.1.0-20-amd64`, already present on `soc-01` | Install the image via `linux-image-amd64`, reboot, and verify the active kernel and network service recovery |

Debian lists the historical fix under [DSA-5724-1](https://security-tracker.debian.org/tracker/DSA-5724-1). Its [package archive acceptance notice](https://tracker.debian.org/news/1488984/accepted-openssh-192p1-2deb12u2-source-into-stable-security/) confirms the earlier build. The virtual transaction includes `openssh-client` and `openssh-sftp-server` from the same build. The advisory finding applies to the SSH server. This exercise models a service restart after installation and has no reboot requirement.

The assessment covers the installed and running SSH daemon. Canonical publishes a CVSS base score of 8.1 (High). Debian's historical fixed build determines applicability for this fixture. [Canonical CVE record](https://ubuntu.com/security/CVE-2024-6387)

The Debian revision determines which build contains the backport. The package comparator follows [Debian Policy's version ordering](https://www.debian.org/doc/debian-policy/ch-controlfields.html#version). The simulator evaluates the selected distribution build only. Other packages and releases have no assessment coverage in this fixture.

Debian fixed CVE-2024-26585, a Linux kernel TLS race condition, in Bookworm's `linux` source package version `6.1.85-1` on April 13, 2024. The older `6.1.76-1` Bookworm source was accepted February 1, 2024. The archived Debian bug reports identify the corresponding amd64 image builds. The July exercise pins these historical builds for maintenance practice. The assessment recognizes only the two modeled Bookworm amd64 builds. [Debian CVE tracker](https://security-tracker.debian.org/tracker/CVE-2024-26585) · [DSA-5658-1](https://lists.debian.org/debian-security-announce/2024/msg00066.html) · [February source acceptance](https://tracker.debian.org/news/1499745/accepted-linux-6176-1-source-into-proposed-updates/) · [Earlier image record](https://bugs.debian.org/1065320) · [Fixed image record](https://bugs.debian.org/1069642)

The `linux-image-amd64` metapackage follows the corresponding signed amd64 image. The fixed image depends on `kmod`, `linux-base`, and an initramfs provider such as `initramfs-tools`. These prerequisites are preinstalled in the exercise. APT can add an image as a new dependency of a metapackage upgrade and keep the old image installed. The bootloader selects the new default on the next boot. `uname -r` reports a kernel release such as `6.1.0-20-amd64`, while `dpkg -l` reports the Debian binary version `6.1.85-1`. [Debian kernel metapackage documentation](https://www.debian.org/releases/bookworm/amd64/release-notes.en.pdf) · [Historical dependency record](https://bugs.debian.org/1069642) · [Debian APT manual](https://manpages.debian.org/bookworm/apt/apt.8.en.html) · [Debian kernel installation guide](https://www.debian.org/doc/manuals/debian-handbook/sect.kernel-installation.en.html)

Before adding an entry, verify the distribution release, source and binary package names, vendor applicability, historical availability, and the exact fixed build for the scenario's date. Record the service or reboot dependency and the verification that earns credit. Treat unavailable version or applicability evidence as unknown.

## Corporate Enterprise exercises

The Corporate Enterprise exercise is dated July 1, 2025. Its virtual mirrors pin historical builds for maintenance practice. Each advisory keeps its original publication date. The already-fixed Debian 12 collector uses the OpenSSH and kernel builds listed above.

| Advisory | Device and release | Tracked packages | Fixed build | Verification |
| --- | --- | --- | --- | --- |
| CVE-2023-38545 | `web-01`, Ubuntu 22.04 Jammy | `curl`, `libcurl4` | `7.81.0-1ubuntu1.14` | Fixed build, working DNS, and portal health |
| CVE-2025-32463 | `admin-01`, Ubuntu 24.04 Noble | `sudo` | `1.9.15p5-3ubuntu5.24.04.1` | Fixed build, working DNS, and management SSH health |
| CVE-2024-6387 | `internal-01`, Rocky Linux 9 | `openssh-server`, `openssh`, `openssh-clients` | `8.7p1-38.el9_4.1` | Loaded SSH build, DNS, working management SSH, and intranet health |

Canonical lists the Jammy fix for curl and libcurl under USN-6429-1. The assessment reports affected package build and modeled runtime exposure independently. The workload proxy profile influences the second finding. [USN-6429-1](https://ubuntu.com/security/notices/USN-6429-1)

Canonical lists Noble as affected by CVE-2025-32463 and Jammy as unaffected. USN-7604-1 contains fixes for more than one CVE, which accounts for the Jammy package row in the notice. [Canonical CVE status](https://ubuntu.com/security/CVE-2025-32463) · [USN-7604-1](https://ubuntu.com/security/notices/USN-7604-1)

Rocky initially published the SIG/Security hotfix `8.7p1-38.el9_4.security.0.5`. The July 3, 2024 update announced BaseOS `8.7p1-38.el9_4.1`, which supersedes the hotfix. The simulator recognizes both fixed builds and serves BaseOS as the update candidate. It orders RPMs by epoch, version, and release. [Rocky announcement](https://rockylinux.org/news/2024-07-01-openssh-sigalrm-regression) · [RPM version ordering](https://rpm.org/docs/6.0.x/man/rpm-version.7)
