#!/bin/bash
# setup_env.sh - Environment setup for Black Hole Simulation

echo "Setting up environment for Black Hole Simulation..."

# Update package list and install system dependencies
sudo apt-get update -y
sudo apt-get install -y python3-pip libglu1-mesa ffmpeg python3-numpy python3-matplotlib python3-tqdm

# Alternatively, install via pip if preferred or if system packages are outdated
# pip3 install numpy matplotlib tqdm

echo "Environment setup complete."
