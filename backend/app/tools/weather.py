import requests
from langchain_core.tools import tool


@tool
def get_weather(location: str) -> str:
    """Retrieve current weather (temperature, feels-like, humidity, precipitation, wind)
    for a city or region using Open-Meteo. Current measurements only, not forecasts.
    Never assume the user's location if omitted.
    """
    if not location or not str(location).strip():
        return "Please provide a valid location name."

    try:
        # Step 1: Find the location's coordinates
        geo_url = "https://geocoding-api.open-meteo.com/v1/search"

        geo_response = requests.get(
            geo_url,
            params={
                "name": location,
                "count": 5,
                "language": "en",
                "format": "json",
            },
            timeout=10,
        )
        geo_response.raise_for_status()
        geo_data = geo_response.json()

        if not geo_data.get("results"):
            return f"Could not find the location: {location}."

        city = geo_data["results"][0]
        lat = city["latitude"]
        lon = city["longitude"]
        city_name = city.get("name", location)
        country = city.get("country", "")

        # Step 2: Fetch current weather
        weather_response = requests.get(
            "https://api.open-meteo.com/v1/forecast",
            params={
                "latitude": lat,
                "longitude": lon,
                "current": (
                    "temperature_2m,relative_humidity_2m,"
                    "apparent_temperature,precipitation,wind_speed_10m"
                ),
            },
            timeout=10,
        )
        weather_response.raise_for_status()
        current = weather_response.json().get("current", {})

        if not current:
            return f"Weather data is unavailable for {city_name}."

        return (
            f"Current weather in {city_name}, {country}:\n"
            f"- Temperature: {current.get('temperature_2m')}°C\n"
            f"- Feels like: {current.get('apparent_temperature')}°C\n"
            f"- Humidity: {current.get('relative_humidity_2m')}%\n"
            f"- Precipitation: {current.get('precipitation')} mm\n"
            f"- Wind speed: {current.get('wind_speed_10m')} km/h"
        )

    except requests.RequestException as e:
        return f"Weather service request failed: {e}"
    except (ValueError, KeyError, TypeError) as e:
        return f"Could not process weather data: {e}"
