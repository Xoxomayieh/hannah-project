from rest_framework import serializers


class CoordsSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lng = serializers.FloatField(min_value=-180, max_value=180)


class PlanTripSerializer(serializers.Serializer):
    current_location = serializers.CharField(max_length=255)
    pickup_location = serializers.CharField(max_length=255)
    dropoff_location = serializers.CharField(max_length=255)
    # Sent when the user picked an autocomplete result, so the trip uses the
    # exact place they chose rather than a second guess at its name.
    current_coords = CoordsSerializer(required=False, allow_null=True)
    pickup_coords = CoordsSerializer(required=False, allow_null=True)
    dropoff_coords = CoordsSerializer(required=False, allow_null=True)
    cycle_used_hrs = serializers.FloatField(min_value=0, max_value=70, default=0)
    # Kept as text so DRF doesn't stamp the server's time zone on a local time.
    start_time = serializers.CharField(required=False, allow_null=True, allow_blank=True)

    def validate_start_time(self, value):
        from django.utils.dateparse import parse_datetime
        if not value:
            return None
        try:
            parsed = parse_datetime(value)
        except ValueError:
            parsed = None
        if parsed is None or not 2000 <= parsed.year <= 2100:
            raise serializers.ValidationError("Enter a valid departure time.")
        return parsed

    def location(self, key: str):
        label = self.validated_data[f"{key}_location"]
        coords = self.validated_data.get(f"{key}_coords")
        return {"label": label, **coords} if coords else label
