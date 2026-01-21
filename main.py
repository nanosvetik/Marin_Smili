import os
import requests
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import JSONResponse, FileResponse
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

app = FastAPI()

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configuration from .env
SIMLI_API_KEY = os.getenv("SIMLI_API_KEY")
SIMLI_FACE_ID = os.getenv("SIMLI_FACE_ID")
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")

if not SIMLI_API_KEY or not SIMLI_FACE_ID:
    print("Warning: SIMLI_API_KEY or SIMLI_FACE_ID not found in .env")

@app.post("/token")
async def get_session_token():
    """
    Requests a session token from Simli API.
    """
    url = "https://api.simli.ai/startAudioToVideoSession"
    
    payload = {
        "faceId": SIMLI_FACE_ID,
        "isPrebuilt": False, # Manual Relay Mode
        "syncAudio": True,   # Reverting to Simli audio for perfect sync
        "handleSilence": True,
        "maxSessionLength": 3600,
        "maxIdleTime": 300,
        "apiKey": SIMLI_API_KEY,
    }
    
    headers = {
        "Content-Type": "application/json",
    }
    
    print(f"Requesting Simli token from: {url}")
    
    try:
        response = requests.post(url, json=payload, headers=headers)
        response.raise_for_status()
        data = response.json()
        return JSONResponse(content=data)
    except requests.exceptions.RequestException as e:
        print(f"Error getting Simli token: {e}")
        if e.response:
             print(f"Response: {e.response.text}")
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/openai-ephemeral-token")
async def get_openai_token():
    """
    Requests an ephemeral token from OpenAI Realtime API.
    """
    url = "https://api.openai.com/v1/realtime/sessions"
    
    if not OPENAI_API_KEY:
         print("Error: OPENAI_API_KEY is missing in environment.")
         raise HTTPException(status_code=500, detail="OPENAI_API_KEY not set")

    payload = {
        "model": "gpt-4o-realtime-preview-2024-12-17",
        "voice": "ash",
        "instructions": "You are a helpful assistant. You are capable of speaking Russian fluently. Always converse in Russian unless asked otherwise.",
    }

    # Define headers correctly (removed duplicated logic)
    headers = {
        "Authorization": f"Bearer {OPENAI_API_KEY}",
        "Content-Type": "application/json",
    }

    print(f"Requesting OpenAI token...")
    
    try:
        response = requests.post(url, json=payload, headers=headers)
        if response.status_code != 200:
            print(f"OpenAI Error: {response.text}")
            
        response.raise_for_status()
        data = response.json()
        return JSONResponse(content=data)
    except requests.exceptions.RequestException as e:
        print(f"Error getting OpenAI token: {e}")
        raise HTTPException(status_code=500, detail=str(e))

# Serve static files correctly
app.mount("/static", StaticFiles(directory="static"), name="static")

@app.get("/")
async def read_index():
    return FileResponse("static/index.html")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
