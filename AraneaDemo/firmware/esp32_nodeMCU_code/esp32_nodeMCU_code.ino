#include <WiFi.h>
#include <WebServer.h>
#include <ESP32Servo.h>
#include "webpage.h"

const char *ssid = "LegionTest";
const char *password = "123456789";

WebServer server(80);

// Pin Definitions
const int COXA_PIN  = 13;
const int FEMUR_PIN = 14;
const int TIBIA_PIN = 27;
const int MOTOR_IN1 = 25; // DRV8833 IN1
const int MOTOR_IN2 = 26; // DRV8833 IN2

Servo coxaServo;
Servo femurServo;
Servo tibiaServo;

int motorSpeed = 200;


void handleRoot() {
  server.send_P(200, "text/html", INDEX_HTML);
}

void handleServo() {
  String joint = server.arg("j");
  int angle = constrain(server.arg("a").toInt(), 0, 180);
  if (joint == "c") coxaServo.write(angle);
  else if (joint == "f") femurServo.write(angle);
  else if (joint == "t") tibiaServo.write(angle);
  server.send(200, "text/plain", "OK");
}

void handleCenter() {
  coxaServo.write(90);
  femurServo.write(90);
  tibiaServo.write(90);
  server.send(200, "text/plain", "Centered");
}

void handleMotor() {
  String dir = server.arg("dir");
  if (dir == "fwd") {
    analogWrite(MOTOR_IN1, motorSpeed);
    analogWrite(MOTOR_IN2, 0);
  } else if (dir == "rev") {
    analogWrite(MOTOR_IN1, 0);
    analogWrite(MOTOR_IN2, motorSpeed);
  } else {
    analogWrite(MOTOR_IN1, 0);
    analogWrite(MOTOR_IN2, 0);
  }
  server.send(200, "text/plain", "OK");
}

void handleSpeed() {
  motorSpeed = constrain(server.arg("val").toInt(), 0, 255);
  server.send(200, "text/plain", "OK");
}

void setup() {
  Serial.begin(115200);

  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);

  coxaServo.setPeriodHertz(50);
  femurServo.setPeriodHertz(50);
  tibiaServo.setPeriodHertz(50);

  coxaServo.attach(COXA_PIN, 500, 2400);
  femurServo.attach(FEMUR_PIN, 500, 2400);
  tibiaServo.attach(TIBIA_PIN, 500, 2400);

  coxaServo.write(90);
  femurServo.write(90);
  tibiaServo.write(90);

  pinMode(MOTOR_IN1, OUTPUT);
  pinMode(MOTOR_IN2, OUTPUT);
  analogWrite(MOTOR_IN1, 0);
  analogWrite(MOTOR_IN2, 0);

  WiFi.mode(WIFI_AP);
  WiFi.softAP(ssid, password, 1, 0, 4);
  Serial.print("AP Ready! Open http://");
  Serial.println(WiFi.softAPIP());

  server.on("/", handleRoot);
  server.on("/servo", handleServo);
  server.on("/center", handleCenter);
  server.on("/motor", handleMotor);
  server.on("/speed", handleSpeed);
  server.begin();
}

void loop() {
  server.handleClient();
}
