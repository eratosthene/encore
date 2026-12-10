#!/usr/bin/env bash
# Apply the Encore test-Pi tuning to stock Raspberry Pi OS (trixie, Pi 3B). See ../README.md.
# Run as the normal login user (not root) so the `systemctl --user` masks land in that user's
# ~/.config/systemd/user. Needs passwordless sudo. Nothing is rebooted for you.
#   --keep-desktop   skip the switch to console boot (leaves graphical.target)
set -euo pipefail

keep_desktop=0
[ "${1:-}" = "--keep-desktop" ] && keep_desktop=1
[ "$(id -u)" != "0" ] || { echo "run as your normal user, not root" >&2; exit 1; }

CFG=/boot/firmware/config.txt
sudo cp "$CFG" "$CFG.bak-$(date +%Y%m%d%H%M)"

# 1. HiFiBerry DAC+ (legacy overlay; leaves onboard audio on) and a minimal GPU split.
#    Both under [all]; skipped when already present.
add_all() { grep -qxF "$1" "$CFG" || sudo sed -i "/^\[all\]/a $1" "$CFG"; }
grep -q '^\[all\]' "$CFG" || echo '[all]' | sudo tee -a "$CFG" >/dev/null
add_all 'gpu_mem=16'
add_all 'dtoverlay=hifiberry-dacplus'

# 2. System services Encore does not need. Keep avahi (airpipe discovery), bluetooth,
#    NetworkManager/wpa_supplicant and docker.
sudo systemctl disable --now cups.service cups.socket cups.path cups-browsed.service \
  rpcbind.service rpcbind.socket nfs-blkmap.service wayvnc-control.service || true
sudo systemctl disable NetworkManager-wait-online.service glamor-test.service rp1-test.service || true
sudo touch /etc/cloud/cloud-init.disabled        # cloud-init off after first boot (~7 s of boot)

# 3. Per-user services: desktop portals, gvfs volume monitors and the host PipeWire stack.
#    Encore runs its own PipeWire inside the container; a second one on the host only
#    competes for the sound card.
user_units="xdg-desktop-portal xdg-desktop-portal-gtk xdg-desktop-portal-wlr xdg-document-portal \
xdg-permission-store gvfs-afc-volume-monitor gvfs-goa-volume-monitor gvfs-gphoto2-volume-monitor \
gvfs-mtp-volume-monitor gvfs-udisks2-volume-monitor \
filter-chain.service pipewire.service pipewire.socket pipewire-pulse.service pipewire-pulse.socket \
wireplumber.service mpris-proxy.service"
systemctl --user mask $user_units
systemctl --user stop $user_units 2>/dev/null || true

# 4. labwc autostart without the desktop-icon manager (only matters if you keep the desktop).
mkdir -p "$HOME/.config/labwc"
grep -v pcmanfm /etc/xdg/labwc/autostart > "$HOME/.config/labwc/autostart"

# 5. Boot to console instead of the labwc desktop (the touchscreen stays blank).
if [ "$keep_desktop" = "0" ]; then
  sudo systemctl set-default multi-user.target
fi

echo "Done. Reboot to apply the config.txt, boot-target and cloud-init changes."
