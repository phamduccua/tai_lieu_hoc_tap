# Upload service (Java 17 + Spring Boot) — build đa tầng
# ----- Tầng build: dùng Maven tạo file jar -----
FROM maven:3.9-eclipse-temurin-17 AS build

WORKDIR /app

# Cache dependencies theo pom.xml
COPY pom.xml ./
RUN mvn -q -B dependency:go-offline

# Build jar (bỏ test cho nhanh)
COPY src ./src
RUN mvn -q -B clean package -DskipTests

# ----- Tầng runtime: chỉ cần JRE -----
FROM eclipse-temurin:17-jre

WORKDIR /app

COPY --from=build /app/target/*.jar app.jar

EXPOSE 8080

ENTRYPOINT ["java", "-jar", "app.jar"]
