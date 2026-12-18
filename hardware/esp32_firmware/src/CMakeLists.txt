# VSafe Firmware - Main Component CMakeLists.txt (ESP-IDF)

idf_component_register(
    SRCS "main.cpp"
    INCLUDE_DIRS "."
    REQUIRES 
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
        esp_timer
        esp_system
        freertos
        log
        esp_adc
        i2c
        spi_master
)

# C++17
set_target_properties(${COMPONENT_LIB} PROPERTIES
    CXX_STANDARD 17
    CXX_STANDARD_REQUIRED ON
)