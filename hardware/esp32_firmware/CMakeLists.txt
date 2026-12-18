# VSafe ESP32-S3 Firmware - ESP-IDF Configuration
# Use this instead of PlatformIO if you prefer ESP-IDF native

cmake_minimum_required(VERSION 3.16)

# Include ESP-IDF build system
include($ENV{IDF_PATH}/tools/cmake/project.cmake)

project(vsafe-firmware VERSION 1.0.0)

# Components
set(COMPONENT_SRCDIRS "src")
set(COMPONENT_ADD_INCLUDEDIRS "include")

# Required components
set(COMPONENT_REQUIRES 
    driver 
    esp_wifi 
    esp_bt 
    bt 
    nvs_flash 
    spi_flash 
    sdmmc 
    fatfs 
    tinygps 
    cxx
)

# C++ standard
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Compiler flags
target_compile_options(${COMPONENT_LIB} PRIVATE
    -Wall -Wextra -Wpedantic
    -Wno-unused-parameter
    -Wno-sign-compare
    -D FIRMWARE_VERSION=\"1.0.0\"
)

# Linker flags for larger firmware
target_link_libraries(${COMPONENT_LIB} PRIVATE
    -Wl,--gc-sections
)