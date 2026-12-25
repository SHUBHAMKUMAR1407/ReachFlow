ROOT := $(dir $(abspath $(lastword $(MAKEFILE_LIST))))..

build-CampaignProcessorFunction:
	npm --prefix "$(ROOT)" run build:workers -- processor "$(ARTIFACTS_DIR)"
