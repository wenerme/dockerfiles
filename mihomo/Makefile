REPO_ROOT ?= $(shell git rev-parse --show-toplevel)
-include $(REPO_ROOT)/build.mk

# Read the single-line Bake defaults so ambient environment variables cannot change a Make build's pin or tag.
bake_default = $(or $(shell awk -F '"' '$$1 == "variable " && $$2 == "$(1)" && $$3 ~ /default[[:space:]]*=/ { print $$4 }' docker-bake.hcl),$(error missing one-line Bake default for $(1)))
export VERSION := $(call bake_default,MIHOMO_VERSION)
export MIHOMO_REV := $(call bake_default,MIHOMO_REV)

print:
push:
