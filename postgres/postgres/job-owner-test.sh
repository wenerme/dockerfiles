#!/usr/bin/env bash
# Verify scheduled jobs using only a newly initialized, network-isolated database.
# Arguments: loopback image by digest, platform, candidate SHA, server_version_num, legacy and target extension versions.
set -euo pipefail

if [[ $# != 6 ]]; then
  echo 'usage: job-owner-test.sh LOOPBACK_IMAGE PLATFORM CANDIDATE_SHA PG_VERSION_NUM LEGACY_TS TARGET_TS' >&2
  exit 2
fi
image=$1 platform=$2 source=$3 server=$4 legacy=$5 target=$6
[[ "$image" =~ ^(localhost|127\.0\.0\.1):5000/[-a-z0-9./]+@sha256:[0-9a-f]{64}$ ]]
[[ "$platform" = linux/amd64 || "$platform" = linux/arm64 ]]
[[ "$source" =~ ^[0-9a-f]{40}$ && "$server" =~ ^[0-9]{6}$ ]]
[[ "$legacy" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$target" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$legacy" != "$target" ]]

docker pull --platform "$platform" "$image" >&2
image_id=$(docker image inspect --format '{{.Id}}' "$image")
revision=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
test "$revision" = "$source"
test "$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")" = "$platform"
printf 'SOURCE\t%s\t%s\t%s\t%s\n' "$platform" "$source" "$image" "$image_id"

cid=$(docker run -d --rm --pull=never --platform "$platform" --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust "$image" postgres -c listen_addresses= \
  -c shared_preload_libraries=timescaledb -c timescaledb.telemetry_level=off \
  -c max_worker_processes=24 -c timescaledb.max_background_workers=12)
cleanup() {
  local rc=$?
  if (( rc != 0 )); then docker logs --tail 45 "$cid" >&2 || true; fi
  docker rm -f "$cid" >/dev/null 2>&1 || true
}
trap cleanup EXIT

sql() { docker exec -i "$cid" psql -U postgres -XqAt -v ON_ERROR_STOP=1 "$@"; }
ready=0
for _ in $(seq 1 75); do
  if docker exec "$cid" sh -ec 'test "$(head -1 /proc/1/comm)" = postgres && pg_isready -q -U postgres'; then
    ready=1
    break
  fi
  sleep 1
done
test "$ready" = 1
test "$(sql -d postgres -c 'SHOW server_version_num')" = "$server"

sql -d postgres <<'SQL'
CREATE ROLE owner_probe_app LOGIN NOSUPERUSER;
CREATE DATABASE owner_probe_super OWNER postgres;
CREATE DATABASE owner_probe_app OWNER owner_probe_app;
SQL

# The privileged job in the regular-owned database represents a legacy catalog entry,
# not a procedure called manually. Both controls execute only a no-op in the disposable cluster.
for db in owner_probe_super owner_probe_app; do
  sql -d "$db" -v "legacy=$legacy" <<'SQL'
CREATE EXTENSION timescaledb VERSION :'legacy';
CREATE PROCEDURE public.owner_probe_privileged(job_id integer, config jsonb)
LANGUAGE plpgsql AS $$ BEGIN NULL; END; $$;
SELECT add_job('public.owner_probe_privileged', interval '3 seconds', fixed_schedule => false,
               initial_start => clock_timestamp() + interval '2 seconds');
SQL
done
sql -d owner_probe_app <<'SQL'
SET ROLE owner_probe_app;
CREATE PROCEDURE public.owner_probe_regular(job_id integer, config jsonb)
LANGUAGE plpgsql AS $$ BEGIN NULL; END; $$;
SELECT add_job('public.owner_probe_regular', interval '3 seconds', fixed_schedule => false,
               initial_start => clock_timestamp() + interval '2 seconds');
SQL

owner_flags() {
  sql -d "$1" -v "job=$2" <<'SQL'
SELECT concat(d_owner.rolsuper::int, '/', j_owner.rolsuper::int)
FROM timescaledb_information.jobs j
JOIN pg_database d ON d.datname = current_database()
JOIN pg_roles d_owner ON d_owner.oid = d.datdba
JOIN pg_roles j_owner ON j_owner.rolname = j.owner::text
WHERE j.proc_schema = 'public' AND j.proc_name = :'job' AND j.scheduled;
SQL
}

successes() {
  local value
  value=$(sql -d "$1" -v "job=$2" <<'SQL'
SELECT coalesce(s.total_successes, 0)
FROM timescaledb_information.jobs j
LEFT JOIN timescaledb_information.job_stats s ON s.job_id = j.job_id
WHERE j.proc_schema = 'public' AND j.proc_name = :'job';
SQL
  )
  [[ "$value" =~ ^[0-9]+$ ]] || { printf 'missing success counter: %s %s\n' "$1" "$2" >&2; return 1; }
  printf '%s\n' "$value"
}

await_growth() {
  local db=$1 job=$2 before=$3 value
  for _ in $(seq 1 85); do
    value=$(successes "$db" "$job") || return 1
    if (( value >= before + 2 )); then printf '%s\n' "$value"; return 0; fi
    sleep 1
  done
  printf 'no recurring success: %s %s before=%s after=%s\n' "$db" "$job" "$before" "$value" >&2
  return 1
}

assert_roles() {
  test "$(owner_flags owner_probe_super owner_probe_privileged)" = 1/1
  test "$(owner_flags owner_probe_app owner_probe_regular)" = 0/0
  test "$(owner_flags owner_probe_app owner_probe_privileged)" = 0/1
}

assert_roles
for db in owner_probe_super owner_probe_app; do
  count=$(await_growth "$db" owner_probe_privileged 0)
  printf 'LEGACY\t%s\t%s\tprivileged\t%s\n' "$legacy" "$db" "$count"
done
count=$(await_growth owner_probe_app owner_probe_regular 0)
printf 'LEGACY\t%s\towner_probe_app\tregular\t%s\n' "$legacy" "$count"

for db in owner_probe_super owner_probe_app; do
  sql -d "$db" -c "SELECT alter_job(job_id, scheduled => false) FROM timescaledb_information.jobs WHERE proc_name IN ('owner_probe_privileged', 'owner_probe_regular')" >/dev/null
  # A recurring no-op may have started already; let it exit before taking the upgrade lock.
  quiet=0
  for _ in $(seq 1 20); do
    if [[ $(sql -d "$db" -c "SELECT count(*) FROM timescaledb_information.job_stats WHERE job_status='Running'") = 0 ]]; then quiet=1; break; fi
    sleep 1
  done
  test "$quiet" = 1
  sql -d "$db" -v "target=$target" <<'SQL'
ALTER EXTENSION timescaledb UPDATE TO :'target';
SQL
  test "$(sql -d "$db" -c "SELECT extversion FROM pg_extension WHERE extname='timescaledb'")" = "$target"
done

denials() {
  sql -d owner_probe_app <<'SQL'
SELECT count(*)
FROM timescaledb_information.job_history h
JOIN timescaledb_information.jobs j ON j.job_id = h.job_id
WHERE j.proc_schema = 'public' AND j.proc_name = 'owner_probe_privileged'
  AND NOT h.succeeded AND h.sqlerrcode = '42501'
  AND h.err_message LIKE 'permission denied to run background job as superuser%';
SQL
}

super_before=$(successes owner_probe_super owner_probe_privileged)
regular_before=$(successes owner_probe_app owner_probe_regular)
blocked_before=$(successes owner_probe_app owner_probe_privileged)
denied_before=$(denials)
[[ "$denied_before" =~ ^[0-9]+$ ]]

for db in owner_probe_super owner_probe_app; do
  # Set the initial due time once; all counted runs come from the scheduler, not CALL run_job.
  sql -d "$db" -c "SELECT alter_job(job_id, scheduled => true, next_start => clock_timestamp() + interval '2 seconds') FROM timescaledb_information.jobs WHERE proc_name IN ('owner_probe_privileged', 'owner_probe_regular')" >/dev/null
done
assert_roles

super_after=$(await_growth owner_probe_super owner_probe_privileged "$super_before")
regular_after=$(await_growth owner_probe_app owner_probe_regular "$regular_before")
denied_after=$denied_before
for _ in $(seq 1 65); do
  denied_after=$(denials)
  [[ "$denied_after" =~ ^[0-9]+$ ]]
  if (( denied_after > denied_before )); then break; fi
  sleep 1
done
blocked_after=$(successes owner_probe_app owner_probe_privileged)
printf 'UPGRADED\t%s\towner_probe_super\tprivileged\t%s\t%s\n' "$target" "$super_before" "$super_after"
printf 'UPGRADED\t%s\towner_probe_app\tregular\t%s\t%s\n' "$target" "$regular_before" "$regular_after"
printf 'UPGRADED\t%s\towner_probe_app\tprivileged\t%s\t%s\t42501\t%s\t%s\n' \
  "$target" "$blocked_before" "$blocked_after" "$denied_before" "$denied_after"
test "$blocked_before" = "$blocked_after"
(( denied_after > denied_before ))
printf 'OWNER_GATE\t%s\tPASS\n' "$platform"
