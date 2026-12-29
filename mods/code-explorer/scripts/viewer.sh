# Shows any file in a terminal window. Sourced by the windows of hooks/popup.ts, which bring `note`;
# run by itself, `viewer.sh <file>` prints what is in a binary file, for the explorer's own preview.
# Every view leaves with the code of the letter pressed: 101 e(dit), 109 m (the next view), 111 o(pen).

have() { command -v "$1" >/dev/null 2>&1; }

# ---- Views as text -------------------------------------------------------------------------------

# $1 the file, $2 the keys to tell of. LESS could hold -F, which closes at once. An older less has no such keys.
page() { LESS= LESSKEY_CONTENT='#command;e quit e;m quit m;o quit o' less -Rc~ "$@"; }
prompt() { local text=${1//\\/\\\\}; text=${text//./\\.}; text=${text//:/\\:}; printf '%s' "-Ps${text//\?/\\?}"; }

view_source() {
  if have bat; then
    bat --color=always --decorations=always --style=header-filename,numbers --paging=never --wrap=never --file-name="${1#"$PWD/"}" -- "$1" | page "$(prompt "$2")"
  else
    page -N "$(prompt "$2")" -- "$1"
  fi
}

# Piped, glow would leave the colors out and not know the width; lines longer than 100 are hard to read.
view_preview() {
  local width; width=$(tput cols)
  CLICOLOR_FORCE=1 glow --style dark --width $((width > 100 ? 100 : width)) -- "$1" | page "$(prompt "$2")"
}

view_contents() { details "$1" 2>&1 | page -S "$(prompt "$2")"; }
view_bytes() { bytes "$1" | page -S "$(prompt "$2")"; }

bytes() {
  if have hexdump; then hexdump -C -n 1048576 -- "$1"; else od -A x -t x1z -N 1048576 -- "$1"; fi
}

# A database opened as one that never changes is neither locked nor given files beside it.
database() {
  local uri=$1 table name
  uri=${uri//%/%25} uri=${uri//\?/%3f} uri=${uri//#/%23}
  uri="file:$uri?immutable=1"
  sqlite3 -readonly "$uri" "select name from sqlite_master where type in ('table', 'view') and name not like 'sqlite_%' order by name" |
    while IFS= read -r table; do
      name="\"${table//\"/\"\"}\""
      printf '\n%s, %s rows\n' "$table" "$(sqlite3 -readonly "$uri" "select count(*) from $name" </dev/null 2>&1)"
      sqlite3 -readonly -cmd '.mode box --wrap 40' "$uri" "select * from $name limit 20" </dev/null 2>&1
    done
}

# What is in a binary file, in words.
details() {
  local kind; kind=$(file -bL --mime-type -- "$1")
  printf '%s\n%s\n\n' "$(file -bL -- "$1")" "$(stat -Lc %s -- "$1" | numfmt --to=iec --suffix=B --format=%.1f)"
  case $kind in
    *sqlite3) have sqlite3 && database "$1" && return ;;
    application/pdf) have pdftotext && pdfinfo "$1" && echo && pdftotext -layout -nopgbrk "$1" - && return ;;
    audio/* | video/*) have ffprobe && ffprobe -hide_banner -i "file:$1" 2>&1 | tail -n +2 && return ;;
    font/* | *font* | *opentype*) have fc-scan && fc-scan -f 'Family   %{family}\nStyle    %{style}\nWeight   %{weight}\nVersion  %{fontversion}\nLetters  %{lang}\n' "$1" && return ;;
    *executable | *sharedlib | *x-object) have readelf && readelf -W -h -l -d "$1" && return ;;
    application/gzip | application/x-xz | application/zstd | application/x-bzip2)
      # Often one packed file, not an archive.
      if have bsdtar && bsdtar -tf "$1" >/dev/null 2>&1; then bsdtar -tvf "$1"; return; fi
      case $kind in *gzip) gzip -dc ;; *xz) xz -dc ;; *zstd) zstd -dc ;; *) bzip2 -dc ;; esac <"$1" 2>/dev/null | head -c 1048576 | cat -v
      return ;;
    *zip* | *-tar | *7z* | *rar* | *java-archive | *openxmlformats* | *opendocument* | *debian* | *rpm | *iso9660* | *cpio)
      have bsdtar && bsdtar -tvf "$1" && return ;;
    image/*) have magick && magick identify -format '%m, %w x %h, %[colorspace], %[bit-depth] bits\n' "$1" 2>/dev/null; echo ;;
  esac
  bytes "$1"
}

# ---- Views as a picture --------------------------------------------------------------------------

# How this terminal draws pictures, by kitty's protocol or by sixels, if at all. It is asked, as names mislead:
# foot may go by another, and variables of the terminal Claude runs in come along. Every terminal answers the second question.
draws() {
  have magick || return
  local answer
  printf '\e_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\e\\\e[c' >/dev/tty
  IFS= read -rs -t 1 -d c answer </dev/tty
  case $answer in
    *'i=31;OK'*) echo kitty ;;
    *';4;'* | *';4') echo sixel ;;
  esac
}

# Asks the terminal for a size in pixels: 14 the window, 16 one cell. Sets $high and $wide.
measure() {
  high='' wide=''
  printf '\e[%st' "$1"
  IFS=';' read -rs -t 1 -d t _ high wide
  [[ $high =~ ^[0-9]+$ && $wide =~ ^[0-9]+$ && $high -gt 0 && $wide -gt 0 ]]
}

# Makes $made/raw.png of page $3 of the file $1, linked as $2, a name without letters ImageMagick reads as orders.
draft() {
  case $kind in
    application/pdf) pdftoppm -png -singlefile -f "$3" -l "$3" -scale-to "$tall" "$2" "$made/raw" ;;
    video/*) ffmpeg -v error -y -ss "$( ((${length%.*} > 10)) && echo 3 || echo 0)" -i "file:$2" -frames:v 1 "$made/raw.png" </dev/null ;;
    font/* | *font* | *opentype*)
      magick -background white -fill black -font "$2" -pointsize 48 -interline-spacing 12 \
        label:'ABCDEFGHIJKLMNOPQRSTUVWXYZ\nabcdefghijklmnopqrstuvwxyz\n0123456789 .,;:!?&@#%%()[]{}\nThe quick brown fox jumps\nover the lazy dog' -bordercolor white -border 24 "$made/raw.png" ;;
    image/svg+xml) if have rsvg-convert; then rsvg-convert -a -w "$broad" -h "$tall" -o "$made/raw.png" "$2"; else magick "$2" "$made/raw.png"; fi ;;
    image/vnd.microsoft.icon | image/x-icon) magick "$2" -set option:area '%[fx:w*h]' "$made/icon-%03d.png" && cp "$(magick identify -format '%[fx:w*h] %i\n' "$made"/icon-*.png | sort -n | tail -1 | cut -d' ' -f2-)" "$made/raw.png" ;;
    *) magick "$2[0]" -auto-orient "$made/raw.png" ;;
  esac 2>/dev/null
  [ -s "$made/raw.png" ]
}

# Fits it to the window, small ones larger, over a checkerboard where it lets light through.
fitted() {
  local size; size=$(magick identify -format '%w %h' "$made/raw.png") || return
  local w=${size% *} h=${size#* } fit="${broad}x${tall}>"
  ((w > 128 || h > 128)) || fit='400%'
  ((w > 48 || h > 48)) || fit='800%'
  magick "$made/raw.png" $([[ $fit != *% ]] || echo -filter point) -resize "$fit" \
    \( +clone -alpha off -tile pattern:checkerboard -draw 'color 0,0 reset' \) +swap -compose over -composite "png32:$made/shown.png"
}

view_picture() {
  local file=$1 keys=$2 made high wide broad tall page=1 pages=1 length=0 again key rest code link
  made=$(mktemp -d) || return 0
  # Also when a new window closes this one.
  trap 'rm -rf "$made"; exit 0' TERM HUP
  link="$made/file.${file##*.}"
  [[ ${file##*/} == *.* && ${file##*.} =~ ^[A-Za-z0-9]+$ ]] || link="$made/file"
  ln -s "$file" "$link"
  case $kind in
    application/pdf) pages=$(pdfinfo "$file" 2>/dev/null | awk '/^Pages:/ { print $2 }'); pages=${pages:-1} ;;
    video/*) length=$(ffprobe -v error -show_entries format=duration -of csv=p=0 -i "file:$file"); [[ $length =~ ^[0-9.]+$ ]] || length=0 ;;
  esac
  ((pages == 1)) || keys="n next page   p page before   $keys"
  trap 'again=1' WINCH
  printf '\e[?25l'
  while :; do
    again=''
    if measure 16; then local line=$high; else local line=20; fi
    if measure 14; then broad=$wide tall=$((high - 4 * line)); else broad=1200 tall=800; fi
    printf '\e_Ga=d,q=2\e\\\e[H\e[2J\e[1m%s\e[0m  \e[2m%s\e[0m\e[2;1H' "${file#"$PWD/"}" \
      "$( ((pages > 1)) && echo "page $page of $pages" || magick identify -format '%w x %h' "$link[0]" 2>/dev/null)"
    if draft "$file" "$link" "$page" && fitted; then
      if [ "$drawing" = kitty ]; then
        printf '\n\e_Ga=T,q=2,f=100,t=f;%s\e\\' "$(printf '%s' "$made/shown.png" | base64 -w0)"
      else
        printf '\n'; magick "$made/shown.png" sixel:-
      fi
    else
      printf '\n  This cannot be drawn. m shows it another way.'
    fi
    printf '\e[%s;1H\e[7m %s \e[0m' "$(tput lines)" "$keys"
    code=''
    while [ -z "$again$code" ]; do
      # In short waits, so that a window that changed its size is seen.
      IFS= read -rsn1 -t .3 key || { (($? > 128)) && continue; code=0; break; }
      case $key in
        q) code=0 ;;
        m) code=109 ;;
        o) code=111 ;;
        e) [[ $keys != *'e edit'* ]] || code=101 ;;
        n | j | l | ' ') ((page >= pages)) || page=$((page + 1)) again=1 ;;
        p | k | h) ((page <= 1)) || page=$((page - 1)) again=1 ;;
        $'\e')
          rest=''; IFS= read -rsn2 -t .05 rest
          case $rest in
            '') code=0 ;;
            '[B' | '[C' | '[6') ((page >= pages)) || page=$((page + 1)) again=1 ;;
            '[A' | '[D' | '[5') ((page <= 1)) || page=$((page - 1)) again=1 ;;
          esac ;;
      esac
    done
    [ -z "$code" ] || break
  done
  trap - WINCH TERM HUP
  rm -rf "$made"
  printf '\e_Ga=d,q=2\e\\\e[?25h\e[H\e[2J'
  return "$code"
}

# ---- Editing, and going from view to view --------------------------------------------------------

# Edits a file in the terminal. The editor runs the way git runs it, so that one set with arguments works.
edit() {
  local editor=$1 name=$1 one
  [[ $name != omarchy-launch-editor* ]] || name=$(cat ~/.local/state/omarchy/defaults/editor 2>/dev/null)
  name=${name%% *}
  case ${name##*/} in
    # These open a window of their own, and this one would close at once.
    '' | code | code-insiders | codium | cursor | zed | zeditor | subl | sublime_text | plain | gedit | kate)
      for one in nvim vim vi nano; do have $one && editor=$one && name=$one && break; done ;;
  esac
  if [[ ${name##*/} == nvim ]]; then
    [[ $editor != omarchy-launch-editor* ]] || editor=nvim
    editor+=" --listen $XDG_RUNTIME_DIR/code-explorer-$$.sock"
    note "$XDG_RUNTIME_DIR/code-explorer-$$.sock"
  else
    note '?'
  fi
  exec sh -c "$editor \"\$1\"" sh "$2"
}

# The ways to show a file, the best first.
views() {
  local picture=''
  [ -z "$drawing" ] || picture=picture
  case $kind in
    image/svg+xml) echo $picture source; return ;;
    image/*) echo $picture ${picture:-contents} bytes | tr ' ' '\n' | uniq; return ;;
    application/pdf) have pdftoppm || picture=''; echo $picture contents; return ;;
    video/*) have ffmpeg || picture=''; echo $picture contents; return ;;
    font/* | *font* | *opentype*) echo $picture contents; return ;;
  esac
  if [ "$is_binary" ]; then echo contents bytes; return; fi
  case ${1,,} in *.md | *.markdown | *.mdx) ! have glow || echo preview ;; esac
  echo source
}

# $1 the editor, $2 the file.
view() {
  local file=$2 kind='' is_binary='' drawing='' at=0 keys next code
  [[ $file == /* ]] || file=$PWD/$file
  if have file; then
    kind=$(file -bL --mime-type -- "$file")
    [ "$(file -bL --mime-encoding -- "$file")" != binary ] || [ ! -s "$file" ] || is_binary=1
    # What `file` knows no name for may be a script with an odd letter in it: binary is what holds a zero byte.
    [ "$kind" != application/octet-stream ] || head -c 8000 -- "$file" | LC_ALL=C grep -qaP '\x00' || is_binary=''
  fi
  case $kind in image/* | video/* | application/pdf | font/* | *font* | *opentype*) drawing=$(draws) ;; esac
  local -a all; mapfile -t all < <(views "$file" | tr ' ' '\n')
  while :; do
    next=$(((at + 1) % ${#all[@]}))
    keys='q close'
    [ "$is_binary" ] || keys+='   e edit'
    ((${#all[@]} == 1)) || keys+="   m ${all[next]}"
    keys+='   o open in its app'
    [ "${all[at]}" = picture ] || keys+='   / search'
    "view_${all[at]}" "$file" "$keys "
    code=$?
    case $code in
      101) [ "$is_binary" ] || edit "$1" "$file" ;;
      109) at=$next ;;
      111) setsid -f xdg-open "$file" </dev/null >/dev/null 2>&1; return 0 ;;
      *) return 0 ;;
    esac
  done
}

[[ ${BASH_SOURCE[0]} != "$0" ]] || details "$1" 2>&1 | head -c 65536
