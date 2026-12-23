# >>> talpy-den >>>
# Snapshot for Talpy Den (plan limits + context window).
# Needs $input to hold the status-line JSON; silent and atomic, and it never
# fails (not even under set -e), so it can't break the status line. Plain
# POSIX sh, so it works in sh (dash), bash and
# zsh scripts. The profile dir comes from the transcript path
# (<cfg>/projects/<project>/<session>.jsonl), else CLAUDE_CONFIG_DIR, links resolved.
# The snapshot is filed under the folder's name and names the folder itself
# (talpyDenConfigDir), so two folders of one name keep theirs apart.
# Runs in a subshell so the private umask and variables stay local.
(
  umask 077
  cw_sid='' cw_tp=''
  eval "$(printf '%s' "$input" | jq -r '@sh "cw_sid=\(.session_id // "") cw_tp=\(.transcript_path // "")"')"
  cw_cfg="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
  case "$cw_tp" in */projects/*) cw_cfg="${cw_tp%/projects/*}" ;; esac
  cw_cfg="${cw_cfg%/}"
  # A link like ~/.claude can be switched to another profile: file the
  # snapshot under the real folder, so it can't be credited to the wrong one.
  cw_cfg=$(cd -- "$cw_cfg" >/dev/null 2>&1 && pwd -P || printf '%s' "$cw_cfg")
  case "$cw_sid" in ''|*[!A-Za-z0-9_-]*) ;; *)
    cw_dir="${XDG_CACHE_HOME:-$HOME/.cache}/talpy-den/statusline/${cw_cfg##*/}"
    cw_out=$(printf '%s' "$input" | jq -c --arg d "$cw_cfg" '. + {talpyDenConfigDir: $d}') || cw_out=$input
    # Written under a name nobody can guess and only as a new file (set -C),
    # then renamed: other programs may write in ~/.cache, and a link one
    # puts there never has this write into the file it names.
    mkdir -p "$cw_dir" && cw_tmp=$(mktemp -u "$cw_dir/.$cw_sid.XXXXXX") && set -C &&
      printf '%s\n' "$cw_out" > "$cw_tmp" && mv -f "$cw_tmp" "$cw_dir/$cw_sid.json"
  ;; esac
) 2>/dev/null || :
# <<< talpy-den <<<
