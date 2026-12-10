# Itrosh connection recovery — 10 December 2026

A Docker daemon restart at 15:13 UTC exposed a fixed-address collision. The Mongo container acquired 172.18.0.3, while web-org still explicitly required that address. Web-org exited with `failed to set up container networking: Address already in use`; the shared Nginx gateway then failed startup because its OHC web upstream was unavailable.

Recovered the API, organisation frontend and administrator frontend using automatic Docker addressing. Kept their exact running image versions, including the newer prescription release. The Mongo container and its volumes were not restarted, recreated or edited. No application source or user passwords were changed during recovery.

The active deployment chain now ends with `/opt/ohc-rx10/backups/network-recovery-20261210-1523/compose.release.yaml`. It explicitly preserves the current images and clears fixed addresses using Compose `!reset null`. Keep that override in subsequent deployment chains. The repository equivalent for networking is `deploy/compose.automatic-addressing.yaml`; preserve current image pins when applying it.

Validated the merged Compose configuration, automatic IPAM settings, Nginx syntax, healthy API/gateway, HTTPS root redirect and both desktop/mobile login pages. Browser verification performs no sign-in or clinical writes. Akshar was not accessed.
