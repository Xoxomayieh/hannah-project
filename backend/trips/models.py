import secrets

from django.db import models


def new_public_id() -> str:
    return secrets.token_urlsafe(16)


class Trip(models.Model):
    # Unguessable handle used in share links and by Rig. The integer primary key
    # is never exposed, so one visitor can't page through other people's trips.
    public_id = models.CharField(max_length=32, unique=True, null=True, editable=False)
    current_location = models.CharField(max_length=255)
    pickup_location = models.CharField(max_length=255)
    dropoff_location = models.CharField(max_length=255)
    cycle_used_hrs = models.FloatField()
    start_time = models.DateTimeField(auto_now_add=True)
    # The full API response, so a shared trip shows exactly what was planned
    # instead of a fresh plan against today's clock.
    plan = models.JSONField(null=True, editable=False)

    def __str__(self):
        return f"{self.current_location} → {self.pickup_location} → {self.dropoff_location}"


class RouteLeg(models.Model):
    trip = models.ForeignKey(Trip, related_name='legs', on_delete=models.CASCADE)
    distance_miles = models.FloatField()
    duration_hours = models.FloatField()
    start_location = models.CharField(max_length=255)
    end_location = models.CharField(max_length=255)


class DutyEvent(models.Model):
    trip = models.ForeignKey(Trip, related_name='events', on_delete=models.CASCADE)
    status = models.CharField(max_length=50)
    start_time = models.DateTimeField()
    end_time = models.DateTimeField()
    location = models.CharField(max_length=255)
    lat = models.FloatField()
    lng = models.FloatField()
    note = models.TextField(blank=True)
