import logging

from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from core.services import ServiceUnavailable, geocode_suggest

from .models import Trip
from .serializers import PlanTripSerializer
from .services import PlanningError, run_trip_planning

logger = logging.getLogger(__name__)


class LocationSuggestView(APIView):
    def get(self, request):
        try:
            limit = int(request.query_params.get('limit', 5))
        except ValueError:
            limit = 5
        results = geocode_suggest(request.query_params.get('q', ''), limit=min(max(limit, 1), 10))
        return Response({"results": results})


class PlanTripView(APIView):
    """POST trip inputs, get a full plan. Errors are {"error": str, "field": str|null}."""

    def post(self, request):
        form = PlanTripSerializer(data=request.data)
        if not form.is_valid():
            field, message = _first_error(form.errors)
            return Response({"error": message, "field": field}, status=status.HTTP_400_BAD_REQUEST)
        try:
            return Response(run_trip_planning(
                form.location("current"), form.location("pickup"), form.location("dropoff"),
                form.validated_data["cycle_used_hrs"],
                start_time=form.validated_data.get("start_time"),
            ))
        except PlanningError as e:
            return Response({"error": str(e), "field": e.field}, status=status.HTTP_400_BAD_REQUEST)
        except ServiceUnavailable as e:
            return Response(
                {"error": f"{e} Try again in a moment.", "field": None},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except Exception:
            logger.exception("Trip planning failed")
            return Response(
                {"error": "Something went wrong planning this trip. Try again.", "field": None},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class TripDetailView(APIView):
    """A saved plan, by its share token."""

    def get(self, request, public_id):
        trip = get_object_or_404(Trip, public_id=public_id, plan__isnull=False)
        return Response(trip.plan)


def _first_error(errors: dict):
    field, detail = next(iter(errors.items()))
    while isinstance(detail, dict):
        detail = next(iter(detail.values()))
    if isinstance(detail, list):
        detail = detail[0]
    if getattr(detail, "code", "") in ("required", "blank", "null"):
        detail = "Enter a location." if field.endswith("_location") else "This field is required."
    elif field == "cycle_used_hrs":
        detail = "Cycle hours must be between 0 and 70."
    return field, str(detail)
