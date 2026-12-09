FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY bambu_probe.py bambu_tracker.py ./
ENV PYTHONUNBUFFERED=1 STATE_FILE=/data/tracker_state.json FIREBASE_KEY=/config/key.json
CMD ["python", "bambu_tracker.py"]
