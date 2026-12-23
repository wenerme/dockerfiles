REPO_ROOT ?= $(shell git rev-parse --show-toplevel)
# Honor explicit Node build overrides, not the shared defaults for legacy images.
node_alpine_release := $(or $(ALPINE_RELEASE),3.25.1)
node_alpine_version := $(ALPINE_VERSION)
-include $(REPO_ROOT)/build.mk
ALPINE_RELEASE := $(node_alpine_release)
node_alpine_parts := $(subst ., ,$(ALPINE_RELEASE))
ALPINE_VERSION := $(or $(node_alpine_version),$(word 1,$(node_alpine_parts)).$(word 2,$(node_alpine_parts)))
