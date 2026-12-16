/**
 * The acknowledgement MetaCentrum and CERIT-SC require for work done on their
 * resources, verbatim: docs.cerit.io, "Acknowledgements and publications"
 * (platform/access), and docs.metacentrum.cz, "Acknowledgement" (both read
 * 2026-12-16). SpheroSeg runs on the CERIT-SC Kubernetes platform.
 *
 * Not translated: it is a fixed formula and both pages publish it only in
 * English, so the landing page shows it in English in every locale (with
 * `lang="en"`). The project ID 90254 is e-INFRA CZ's for 1 Jan 2023 to
 * 31 Dec 2026 (e-infra.cz, users' duties); when e-INFRA CZ publishes the next
 * ID, change it here.
 */
export const EINFRA_CZ_ACKNOWLEDGEMENT =
  'Computational resources were provided by the e-INFRA CZ project (ID:90254), supported by the Ministry of Education, Youth and Sports of the Czech Republic.';

/**
 * Whether this build runs on e-INFRA CZ resources, which is what makes the
 * sentence true. A build-time switch, `VITE_EINFRA_ACKNOWLEDGEMENT=true`
 * (docker build arg of docker/frontend.optimized.Dockerfile), set only for an
 * image deployed on CERIT-SC. docker-compose.production.yml builds for cvat2,
 * ÚTIA's own server, and sets it to false: a routine frontend rebuild there
 * must not claim computing resources SpheroSeg does not use.
 *
 * Read on every call rather than once at import, so a test can stub it.
 */
export function showEinfraAcknowledgement(): boolean {
  return import.meta.env.VITE_EINFRA_ACKNOWLEDGEMENT === 'true';
}
