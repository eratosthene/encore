#!/usr/bin/env bash
# Undo tuning/apply.sh. Run as the same login user. Leaves the HiFiBerry overlay in place
# (remove `dtoverlay=hifiberry-dacplus` from /boot/firmware/config.txt by hand if unwanted).
set -euo pipefail
[ "$(id -u)" != "0" ] || { echo "run as your normal user, not root" >&2; exit 1; }

sudo sed -i '/^gpu_mem=16$/d' /boot/firmware/config.txt
sudo systemctl set-default graphical.target
sudo rm -f /etc/cloud/cloud-init.disabled
sudo systemctl enable cups.service cups.socket cups.path cups-browsed.service \
  rpcbind.service rpcbind.socket nfs-blkmap.service wayvnc-control.service \
  NetworkManager-wait-online.service glamor-test.service rp1-test.service || true
systemctl --user unmask xdg-desktop-portal xdg-desktop-portal-gtk xdg-desktop-portal-wlr \
  xdg-document-portal xdg-permission-store gvfs-afc-volume-monitor gvfs-goa-volume-monitor \
  gvfs-gphoto2-volume-monitor gvfs-mtp-volume-monitor gvfs-udisks2-volume-monitor \
  filter-chain.service pipewire.service pipewire.socket pipewire-pulse.service \
  pipewire-pulse.socket wireplumber.service mpris-proxy.service
rm -f "$HOME/.config/labwc/autostart"
echo "Reverted. Reboot to apply."
