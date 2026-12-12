#!/bin/sh
set -eu

usage() {
  echo "Uso: sudo sh infra/gateway-namespace.sh --check|--apply ARQUIVO_NFT" >&2
  exit 2
}
[ "$#" = 2 ] || usage
case "$1" in --check|--apply) ;; *) usage ;; esac
[ -f "$2" ] || usage
caller_namespace=$(readlink /proc/self/ns/net)
host_namespace=$(readlink /proc/1/ns/net)

# Check and optional install run in the same namespace process. Reject the caller's namespace.
ip netns exec eiaudit-gateway sh -eu -c '
  current=$(readlink /proc/self/ns/net)
  if [ "$current" = "$1" ] || [ "$current" = "$2" ]; then
    echo "Namespace do gateway coincide com o namespace do host ou do operador." >&2
    exit 1
  fi
  nft --check -f "$4"
  if [ "$3" = "--apply" ]; then nft -f "$4"; fi
' eiaudit "$caller_namespace" "$host_namespace" "$1" "$2"
